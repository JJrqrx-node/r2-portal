// BridgePanel — simplified ETH <-> RQETH bridge.
//
// Wraps the official R-Squared EES (External Exchange Service) backend at
// ees-sta.rsquared.digital. The official portal forces users through a
// 16-step (deposit) or 17-step (withdraw) flow with browser-session-fragile
// manual secret handling. We collapse that into a single state-machine
// driven panel:
//
//   - Auto-generates the SHA-256 preimage/hashlock pair.
//   - Encrypts the preimage at rest (PBKDF2 + AES-GCM keyed off the user's
//     active WIF, which is already in memory after wallet unlock).
//   - Auto-polls Ethereum + EES + R-Squared for state transitions.
//   - Persists state across page reloads in localStorage so closing the tab
//     doesn't lose the bridge job.
//   - One CTA at a time, plain language.
//
// Two flows:
//   Deposit  (ETH on Ethereum -> RQETH on R-Squared)
//   Withdraw (RQETH on R-Squared -> ETH on Ethereum)
//
// Wallet selection on the Ethereum side uses EIP-6963 multi-injected
// providers, so MetaMask, Rabby, Brave Wallet, Coinbase Wallet, Trust, OKX,
// Phantom (EVM), Frame, and others all work. WalletConnect for mobile and
// hardware wallets is a planned v1.1.
//
// SECURITY: This is a non-custodial wrapper. We don't touch user funds.
// All signatures originate from the user's local wallet (Ethereum side) or
// their in-memory R-Squared keys (R-Squared side). The hashlocked atomic
// swap means either both sides settle or both refund.

import {useCallback, useEffect, useState} from "react";
import {useWallet} from "../hooks/useWallet";
import {ExtensionSigningNotice} from "./ExtensionSigningNotice";
import {formatChainError} from "../lib/chainError";
import * as ees from "../lib/bridge/eesClient";
import * as eth from "../lib/bridge/eth";
import * as job from "../lib/bridge/jobStore";
import {
    deriveHashlock,
    generateSecret,
    type SecretPair
} from "../lib/bridge/secret";
import {
    type Eip1193Provider,
    type Eip6963ProviderDetail,
    ensureMainnet,
    getAccounts,
    getChainId,
    listProviders,
    onProvidersChange,
    refreshProviders,
    requestAccounts
} from "../lib/bridge/walletConnect";
import {redeemHtlc, toChainUnits, fromChainUnits, createWithdrawTransferAndHtlc} from "../lib/tx";
import {findHtlcByHashlock} from "../lib/chain";

// --- constants -------------------------------------------------------------

const RQETH_ASSET_ID = "1.3.1";
const RQETH_PRECISION = 8;
const ETH_PRECISION = 18;
const POLL_INTERVAL_MS = 12_000; // ~ETH block time

// EES charges a FLAT 0.006 ETH service fee on every deposit, deducted from
// what it locks on R-Squared. The fee is NOT exposed in /settings — it was
// reverse-engineered by observing 18 consecutive EES->user mirror HTLCs on
// the R-Squared chain, all of which deduct exactly 0.006 from the deposited
// ETH amount. To make the user receive the amount they typed, we GROSS UP
// the on-chain msg.value by this fee. The on-chain deposit contract also
// keeps a tiny 0.0001 ETH gas-fee via its getFee() — we ignore that since
// the contract accepts the full msg.value and EES nets accordingly.
const DEPOSIT_FEE_ETH = "0.006";

// --- helpers ---------------------------------------------------------------

function parseEthToWei(ethStr: string): bigint {
    if (!ethStr || ethStr.trim() === "") return 0n;
    const [intPart, fracRaw = ""] = ethStr.trim().split(".");
    if (fracRaw.length > ETH_PRECISION) {
        throw new Error(`Too many decimal places (max ${ETH_PRECISION})`);
    }
    const frac = (fracRaw + "0".repeat(ETH_PRECISION)).slice(0, ETH_PRECISION);
    const combined = `${intPart || "0"}${frac}`.replace(/^0+(?=\d)/, "");
    return BigInt(combined || "0");
}

function formatWeiToEth(wei: bigint, decimals = 6): string {
    const s = wei.toString().padStart(ETH_PRECISION + 1, "0");
    const intPart = s.slice(0, -ETH_PRECISION) || "0";
    const fracPart = s.slice(-ETH_PRECISION).slice(0, decimals);
    return `${intPart}.${fracPart}`;
}

function shortHash(h: string | undefined, head = 8, tail = 6): string {
    if (!h) return "";
    if (h.length <= head + tail + 3) return h;
    return `${h.slice(0, head)}...${h.slice(-tail)}`;
}

function explorerEthTx(hash: string): string {
    return `https://etherscan.io/tx/${hash}`;
}

// --- main component --------------------------------------------------------

export function BridgePanel() {
    const {session} = useWallet();
    const [settings, setSettings] = useState<ees.EesSettings | null>(null);
    const [settingsError, setSettingsError] = useState<string | null>(null);

    // Wallet picker state
    const [providers, setProviders] = useState<Eip6963ProviderDetail[]>([]);
    const [picked, setPicked] = useState<Eip6963ProviderDetail | null>(null);
    const [ethAddress, setEthAddress] = useState<string | null>(null);
    // When the user explicitly clicks Disconnect we set this flag so the
    // auto-pick effect below does not silently re-adopt the same wallet on
    // the next render. MetaMask keeps the dapp permission cached forever
    // (EIP-2255), so eth_accounts will still return the address even after
    // the user thinks they disconnected. The flag clears the moment they
    // click a wallet again.
    const [userDisconnected, setUserDisconnected] = useState(false);
    const [ethConnectError, setEthConnectError] = useState<string | null>(null);

    // Jobs unlock + list
    const [jobsUnlocked, setJobsUnlocked] = useState(false);
    const [jobs, setJobs] = useState<job.BridgeJobPublic[]>([]);

    // Form state
    const [direction, setDirection] = useState<"deposit" | "withdraw">(
        "withdraw"
    );
    const [amount, setAmount] = useState("");
    const [busy, setBusy] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    // --- bootstrap EES settings ------------------------------------------

    useEffect(() => {
        let cancelled = false;
        ees.getSettings()
            .then((s) => {
                if (!cancelled) setSettings(s);
            })
            .catch((e) => {
                if (!cancelled) setSettingsError(formatChainError(e));
            });
        return () => {
            cancelled = true;
        };
    }, []);

    // --- wallet picker (EIP-6963) ----------------------------------------

    useEffect(() => {
        setProviders(listProviders());
        const off = onProvidersChange(() => setProviders(listProviders()));
        return off;
    }, []);

    // Auto-pick: if any discovered wallet already has an authorized account
    // for r2dex.io, silently adopt it. This avoids forcing a popup when the
    // user is already connected, and recovers cleanly from a stuck
    // `wallet_requestPermissions` state if they approved it in the extension.
    useEffect(() => {
        if (picked) return; // already connected, do nothing
        if (userDisconnected) return; // respect explicit disconnect click
        let cancelled = false;
        (async () => {
            for (const p of providers) {
                const accounts = await getAccounts(p.provider);
                if (cancelled) return;
                if (accounts.length > 0) {
                    setPicked(p);
                    setEthAddress(accounts[0]);
                    setEthConnectError(null);
                    return;
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [providers, picked, userDisconnected]);

    // --- bridge jobs unlock ----------------------------------------------

    useEffect(() => {
        if (!session) {
            setJobsUnlocked(false);
            setJobs([]);
            job.lockJobs();
            return;
        }
        // Extension-sourced sessions have no WIF on the page — the bridge
        // job store needs the active key to encrypt secrets. Phase 2 will
        // route this through the extension. For now we stay locked and the
        // BridgePanel render block surfaces a friendly notice instead.
        if (!session.privKeys?.active) {
            setJobsUnlocked(false);
            setJobs([]);
            job.lockJobs();
            return;
        }
        let cancelled = false;
        job.unlockJobs(session.privKeys.active)
            .then(() => {
                if (cancelled) return;
                setJobsUnlocked(true);
                setJobs(job.listJobs());
            })
            .catch((e) => {
                if (cancelled) return;
                setFormError(formatChainError(e));
            });
        const off = job.onJobsChange(() => {
            if (!cancelled) setJobs(job.listJobs());
        });
        return () => {
            cancelled = true;
            off();
        };
    }, [session]);

    // --- handlers --------------------------------------------------------

    const pickWallet = useCallback(
        async (p: Eip6963ProviderDetail) => {
            setEthConnectError(null);
            setUserDisconnected(false);
            try {
                const accounts = await requestAccounts(p.provider);
                if (accounts.length === 0) {
                    throw new Error("No Ethereum accounts available");
                }
                await ensureMainnet(p.provider);
                setPicked(p);
                setEthAddress(accounts[0]);
            } catch (e) {
                setEthConnectError(formatChainError(e));
            }
        },
        []
    );

    const disconnectEth = useCallback(async () => {
        // Try to revoke the dapp's eth_accounts permission so MetaMask
        // actually forgets us. Supported in MetaMask via EIP-2255 since
        // v11.x; older wallets just throw, which is fine — we still clear
        // our own React state and set userDisconnected so the auto-pick
        // effect won't re-adopt the wallet on the next render.
        const provider = picked?.provider;
        if (provider) {
            try {
                await provider.request({
                    method: "wallet_revokePermissions",
                    params: [{eth_accounts: {}}]
                });
            } catch {
                // Older wallets, non-MetaMask, or providers that don't
                // implement EIP-2255 throw here. Ignored on purpose.
            }
        }
        setPicked(null);
        setEthAddress(null);
        setUserDisconnected(true);
    }, [picked]);

    const startJob = useCallback(async () => {
        setFormError(null);
        if (!session) {
            setFormError("Please unlock your R-Squared wallet first");
            return;
        }
        if (!settings) {
            setFormError("Bridge settings not loaded yet");
            return;
        }
        if (!picked || !ethAddress) {
            setFormError("Connect an Ethereum wallet first");
            return;
        }
        if (!amount || parseFloat(amount) <= 0) {
            setFormError("Enter an amount");
            return;
        }

        // Min checks
        const minDeposit = BigInt(settings.minimum_deposit);
        const minWithdraw = BigInt(settings.minimum_withdraw);
        let amountWei: bigint;
        try {
            amountWei = parseEthToWei(amount);
        } catch (e) {
            setFormError((e as Error).message);
            return;
        }
        // Gross up the deposit msg.value by the EES service fee so the user
        // receives exactly the amount they typed on R-Squared. The min check
        // applies to the TYPED amount — keeps the UI floor predictable.
        let depositGrossWei = amountWei;
        if (direction === "deposit") {
            try {
                depositGrossWei = amountWei + parseEthToWei(DEPOSIT_FEE_ETH);
            } catch (e) {
                setFormError((e as Error).message);
                return;
            }
        }
        if (direction === "deposit" && amountWei < minDeposit) {
            setFormError(
                `Minimum deposit is ${formatWeiToEth(minDeposit, 5)} ETH`
            );
            return;
        }
        if (direction === "withdraw" && amountWei < minWithdraw) {
            setFormError(
                `Minimum withdraw is ${formatWeiToEth(minWithdraw, 5)} ETH`
            );
            return;
        }

        setBusy(true);
        try {
            // 1. Generate secret + hashlock
            const secret: SecretPair = await generateSecret();
            const jobId = job.newJobId();
            const now = Date.now();
            // EES settings expose minimum_timelock / withdraw_timelock in MINUTES (not seconds).
            // The official R-Squared portal uses `moment().add(minimumTimeLock, "minutes").add(1, "day").startOf("day")`
            // — i.e. EES minimum + ~1 day buffer + round up to next UTC midnight.
            // We mirror that here so EES never rejects our HTLC for insufficient timelock,
            // even if wallet signing + ETH inclusion adds a few minutes of latency.
            const timelockMinutes =
                direction === "deposit"
                    ? settings.minimum_timelock
                    : settings.withdraw_timelock;
            const baseMs =
                now + timelockMinutes * 60 * 1000 + 24 * 60 * 60 * 1000;
            // Round UP to the next UTC midnight.
            const baseDate = new Date(baseMs);
            const nextMidnightUtc = Date.UTC(
                baseDate.getUTCFullYear(),
                baseDate.getUTCMonth(),
                baseDate.getUTCDate() + 1
            );
            const timelockUnix = Math.floor(nextMidnightUtc / 1000);

            const publicJob: job.BridgeJobPublic = {
                id: jobId,
                direction,
                phase: "created",
                createdAt: now,
                updatedAt: now,
                rsquaredAccount: session.name,
                amountEth: amount,
                ethAddress,
                hashlockHex: secret.hashlockHex,
                timelockUnix
            };
            await job.addJob(publicJob, {preimageHex: secret.preimageHex});

            // 2. Branch by direction
            if (direction === "deposit") {
                await runDepositStep1(
                    publicJob,
                    secret,
                    settings,
                    picked.provider,
                    ethAddress,
                    depositGrossWei
                );
            } else {
                // Bridge UI is only rendered for brainkey sessions —
                // extension sessions are filtered out by the render guard
                // earlier in this component, so privKeys is always present
                // here at runtime.
                await runWithdrawStep1(
                    publicJob,
                    secret,
                    settings,
                    session.accountId,
                    session.privKeys!.active,
                    ethAddress
                );
            }
            setAmount("");
        } catch (e) {
            setFormError(formatChainError(e));
        } finally {
            setBusy(false);
        }
    }, [direction, amount, picked, ethAddress, session, settings]);

    // --- polling for active jobs -----------------------------------------

    useEffect(() => {
        if (!jobsUnlocked || !settings) return;
        let cancelled = false;
        const tick = async () => {
            const active = job.listJobs().filter(
                (j) =>
                    j.phase !== "deposit:complete" &&
                    j.phase !== "withdraw:complete" &&
                    j.phase !== "refunded" &&
                    j.phase !== "error"
            );
            for (const j of active) {
                if (cancelled) return;
                try {
                    await advanceJob(
                        j,
                        settings,
                        picked?.provider ?? null,
                        session?.accountId ?? null,
                        // Polling only runs after jobsUnlocked, which itself
                        // requires a brainkey session (see useEffect above).
                        session?.privKeys?.active ?? null
                    );
                } catch {
                    // Swallow; the UI will surface real errors when the user
                    // clicks a CTA. Polling errors are noisy and transient.
                }
            }
        };
        const iv = window.setInterval(tick, POLL_INTERVAL_MS);
        // Run once immediately
        void tick();
        return () => {
            cancelled = true;
            window.clearInterval(iv);
        };
    }, [jobsUnlocked, settings, picked, session]);

    // --- render ----------------------------------------------------------

    if (!session) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-md p-6">
                <div className="font-semibold mb-1">Bridge</div>
                <div className="text-text-muted text-sm">
                    Sign in to your R-Squared wallet to bridge between ETH and
                    RQETH.
                </div>
            </div>
        );
    }

    if (session.source === "extension") {
        // Bridge jobs encrypt their secrets with the active WIF and HTLC
        // ops are signed locally — neither is possible through the
        // extension yet. Show a clear notice instead of letting the panel
        // try to read session.privKeys.active and crash.
        return <ExtensionSigningNotice feature="Bridge" variant="block" />;
    }

    if (settingsError) {
        return (
            <div className="bg-bg-panel border border-accent-ask/40 rounded-md p-6">
                <div className="font-semibold text-accent-ask mb-1">
                    Bridge unavailable
                </div>
                <div className="text-sm font-mono">{settingsError}</div>
            </div>
        );
    }

    if (!settings) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-md p-6 text-text-muted text-sm">
                Loading bridge settings...
            </div>
        );
    }

    const activeJobs = jobs.filter(
        (j) =>
            j.phase !== "deposit:complete" &&
            j.phase !== "withdraw:complete" &&
            j.phase !== "refunded"
    );
    const completedJobs = jobs.filter(
        (j) =>
            j.phase === "deposit:complete" ||
            j.phase === "withdraw:complete" ||
            j.phase === "refunded"
    );

    return (
        <div className="flex flex-col gap-4 max-w-3xl mx-auto w-full">
            {/* Form */}
            <div className="bg-bg-panel border border-bg-border rounded-md p-6">
                <div className="font-semibold mb-4">New bridge</div>

                {/* Direction picker */}
                <div className="grid grid-cols-2 gap-2 mb-4">
                    <button
                        onClick={() => setDirection("deposit")}
                        className={
                            "rounded-md py-2 text-sm border " +
                            (direction === "deposit"
                                ? "border-accent-primary bg-accent-primary/10 text-text-primary"
                                : "border-bg-border text-text-muted hover:text-text-primary")
                        }
                    >
                        ETH → RQETH
                    </button>
                    <button
                        onClick={() => setDirection("withdraw")}
                        className={
                            "rounded-md py-2 text-sm border " +
                            (direction === "withdraw"
                                ? "border-accent-primary bg-accent-primary/10 text-text-primary"
                                : "border-bg-border text-text-muted hover:text-text-primary")
                        }
                    >
                        RQETH → ETH
                    </button>
                </div>

                {/* Amount */}
                <label className="block text-xs text-text-muted mb-1">
                    Amount (ETH equivalent)
                </label>
                <input
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={
                        direction === "deposit"
                            ? `min ${formatWeiToEth(BigInt(settings.minimum_deposit), 5)}`
                            : `min ${formatWeiToEth(BigInt(settings.minimum_withdraw), 5)}`
                    }
                    className="w-full bg-bg-base border border-bg-border rounded px-3 py-2 text-sm font-mono mb-2"
                />

                {/* Fee preview */}
                {amount && parseFloat(amount) > 0 && (
                    <div className="text-xs bg-bg-base border border-bg-border rounded px-3 py-2 mb-3 space-y-1">
                        {direction === "deposit" ? (
                            <>
                                <div className="flex justify-between">
                                    <span className="text-text-muted">You send</span>
                                    <span className="font-mono">
                                        {(parseFloat(amount) + parseFloat(DEPOSIT_FEE_ETH)).toFixed(6)} ETH
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-text-muted">Network fee</span>
                                    <span className="font-mono text-text-muted">
                                        {DEPOSIT_FEE_ETH} ETH
                                    </span>
                                </div>
                                <div className="flex justify-between border-t border-bg-border pt-1">
                                    <span className="text-text-primary">You receive</span>
                                    <span className="font-mono text-accent-primary">
                                        {parseFloat(amount).toFixed(6)} RQETH
                                    </span>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="flex justify-between">
                                    <span className="text-text-muted">You send</span>
                                    <span className="font-mono">
                                        {parseFloat(amount).toFixed(6)} RQETH
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-text-muted">Network fee</span>
                                    <span className="font-mono text-text-muted">
                                        {settings.rqeth_withdrawal_fee.toFixed(6)} RQETH
                                    </span>
                                </div>
                                <div className="flex justify-between border-t border-bg-border pt-1">
                                    <span className="text-text-primary">You receive</span>
                                    <span className="font-mono text-accent-primary">
                                        {parseFloat(amount).toFixed(6)} ETH
                                    </span>
                                </div>
                            </>
                        )}
                    </div>
                )}

                {/* Wallet picker */}
                <div className="mb-3">
                    <div className="text-xs text-text-muted mb-1">
                        Ethereum wallet
                    </div>
                    {picked && ethAddress ? (
                        <div className="flex items-center gap-2 bg-bg-base border border-bg-border rounded px-3 py-2 text-sm">
                            <img
                                src={picked.info.icon}
                                alt=""
                                className="w-5 h-5"
                            />
                            <span className="font-mono text-xs">
                                {shortHash(ethAddress, 6, 4)}
                            </span>
                            <span className="text-text-muted text-xs">
                                via {picked.info.name}
                            </span>
                            <button
                                onClick={disconnectEth}
                                className="ml-auto text-xs text-text-muted hover:text-accent-ask"
                            >
                                disconnect
                            </button>
                        </div>
                    ) : (
                        <div className="grid gap-1">
                            {providers.length === 0 && (
                                <div className="text-xs text-text-muted bg-bg-base border border-bg-border rounded px-3 py-2 leading-relaxed">
                                    <div>
                                        No Ethereum wallets detected. Install
                                        MetaMask, Rabby, Brave Wallet, Coinbase
                                        Wallet, or another EIP-6963 wallet.
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            refreshProviders();
                                            setProviders(listProviders());
                                        }}
                                        className="mt-2 text-accent-primary hover:underline"
                                    >
                                        Already installed? Click to retry detection
                                    </button>
                                    <div className="mt-2 text-text-muted">
                                        On Firefox, MetaMask sometimes injects
                                        late. If retry doesn't work, unlock
                                        MetaMask in the toolbar and reload.
                                    </div>
                                </div>
                            )}
                            {providers.map((p) => (
                                <button
                                    key={p.info.uuid}
                                    onClick={() => pickWallet(p)}
                                    className="flex items-center gap-2 bg-bg-base border border-bg-border hover:border-accent-primary rounded px-3 py-2 text-sm text-left"
                                >
                                    <img
                                        src={p.info.icon}
                                        alt=""
                                        className="w-5 h-5"
                                    />
                                    <span>{p.info.name}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    {ethConnectError && (
                        <div className="text-accent-ask text-xs mt-1 font-mono">
                            {ethConnectError}
                        </div>
                    )}
                </div>

                {/* Submit */}
                {formError && (
                    <div className="bg-accent-ask/10 border border-accent-ask/40 rounded px-3 py-2 text-accent-ask text-xs font-mono mb-3">
                        {formError}
                    </div>
                )}
                <button
                    onClick={startJob}
                    disabled={busy || !picked || !amount}
                    className="w-full bg-accent-primary text-bg-base font-semibold rounded py-3 text-sm disabled:opacity-50"
                >
                    {busy ? "Starting..." : "Start bridge"}
                </button>

                <div className="text-[10px] text-text-muted mt-3 leading-relaxed">
                    Fees: flat 0.006 ETH deposit fee or flat 0.015 RQETH
                    withdraw fee taken by EES, plus Ethereum gas (paid by
                    you) and a small R-Squared chain fee. Bridge typically
                    completes in 5-15 minutes once both sides settle.
                </div>

                <div className="text-[11px] text-accent-ask mt-3 leading-relaxed border border-accent-ask/30 bg-accent-ask/5 rounded p-3">
                    Keep this tab open until the bridge completes. The
                    redemption secret lives in this tab’s memory only and
                    is never written to disk — closing or hard-refreshing
                    the tab will lose it, and your funds will only be
                    recoverable by waiting for the 72h timelock refund.
                </div>
            </div>

            {/* Active jobs */}
            {activeJobs.length > 0 && (
                <div className="bg-bg-panel border border-bg-border rounded-md p-6">
                    <div className="font-semibold mb-3">Active</div>
                    <div className="flex flex-col gap-3">
                        {activeJobs.map((j) => (
                            <JobRow
                                key={j.id}
                                job={j}
                                settings={settings}
                                provider={picked?.provider ?? null}
                                ethAddress={ethAddress}
                                session={session}
                            />
                        ))}
                    </div>
                </div>
            )}

            {/* Completed jobs */}
            {completedJobs.length > 0 && (
                <div className="bg-bg-panel border border-bg-border rounded-md p-6">
                    <div className="font-semibold mb-3">History</div>
                    <div className="flex flex-col gap-2">
                        {completedJobs.map((j) => (
                            <div
                                key={j.id}
                                className="flex items-center justify-between text-xs font-mono text-text-muted"
                            >
                                <span>
                                    {j.direction === "deposit" ? "→" : "←"}{" "}
                                    {j.amountEth} ETH
                                </span>
                                <span>{j.phase}</span>
                                <button
                                    onClick={() => void job.removeJob(j.id)}
                                    className="text-text-muted hover:text-accent-ask"
                                >
                                    remove
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

// --- Job row component -----------------------------------------------------

function JobRow({
    job: j,
    settings,
    provider,
    ethAddress,
    session
}: {
    job: job.BridgeJobPublic;
    settings: ees.EesSettings;
    provider: Eip1193Provider | null;
    ethAddress: string | null;
    session: NonNullable<ReturnType<typeof useWallet>["session"]>;
}) {
    const [acting, setActing] = useState(false);
    const [refunding, setRefunding] = useState(false);
    const [refundTx, setRefundTx] = useState<string | null>(null);
    const [confirmAbort, setConfirmAbort] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const timelockSeconds = j.timelockUnix - Math.floor(Date.now() / 1000);
    const expired = timelockSeconds <= 0;

    // "User has funds locked on-chain that need either a redeem (happy path)
    // or a refund (after timelock)." True for any phase past the initial lock
    // until the bridge fully settles or refunds.
    const fundsAtRisk =
        // Withdraw: user RQETH locked from rsq_htlc_pending onward
        (j.direction === "withdraw" &&
            j.phase !== "created" &&
            j.phase !== "withdraw:secret_saved" &&
            j.phase !== "withdraw:complete" &&
            j.phase !== "refunded") ||
        // Deposit: user ETH locked once newContract has gone on-chain
        (j.direction === "deposit" &&
            (j.phase === "deposit:eth_htlc_pending" ||
                j.phase === "deposit:eth_htlc_confirming" ||
                j.phase === "deposit:eth_htlc_confirmed" ||
                j.phase === "deposit:rsq_htlc_waiting" ||
                j.phase === "deposit:rsq_htlc_ready" ||
                j.phase === "deposit:rsq_redeem_pending"));

    // Deposit-side ETH refund is a real on-chain action the user signs.
    // Withdraw-side R-Squared HTLC auto-refunds when claim_period expires
    // (the chain returns funds to `from` automatically — no action needed).
    const canEthRefund =
        j.direction === "deposit" &&
        expired &&
        !!j.ethContractId &&
        !!provider &&
        !!ethAddress;

    const onEthRefund = useCallback(async () => {
        if (!provider || !ethAddress || !j.ethContractId) return;
        setErr(null);
        setRefunding(true);
        try {
            const contractAddress = settings.deposit_contract_address;
            const txHash = await eth.refund(
                provider,
                ethAddress,
                contractAddress,
                j.ethContractId
            );
            setRefundTx(txHash);
            await job.updateJob(j.id, {phase: "refunded"});
        } catch (e) {
            setErr(formatChainError(e));
        } finally {
            setRefunding(false);
        }
    }, [provider, ethAddress, j.ethContractId, j.id, settings.deposit_contract_address]);

    const onAction = useCallback(async () => {
        setErr(null);
        setActing(true);
        try {
            // JobRow only renders for sessions that already passed the
            // brainkey check at the top of BridgePanel, so privKeys is
            // always defined here at runtime.
            await advanceJob(
                j,
                settings,
                provider,
                session.accountId,
                session.privKeys!.active,
                true // requireUserAction = surface the next user-signed step
            );
        } catch (e) {
            setErr(formatChainError(e));
        } finally {
            setActing(false);
        }
    }, [j, settings, provider, session]);

    return (
        <div className="border border-bg-border rounded-md p-3">
            <div className="flex items-center justify-between mb-2">
                <div className="text-xs font-mono">
                    {j.direction === "deposit" ? "→" : "←"} {j.amountEth} ETH
                    <span className="text-text-muted ml-2">#{j.id}</span>
                </div>
                <div className="text-xs text-text-muted">
                    {expired
                        ? "timelock expired"
                        : `expires in ${formatDuration(timelockSeconds)}`}
                </div>
            </div>

            <PhaseTracker job={j} />

            {j.ethTxHash && (
                <div className="text-[10px] text-text-muted mt-2">
                    ETH tx:{" "}
                    <a
                        href={explorerEthTx(j.ethTxHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent-primary hover:underline font-mono"
                    >
                        {shortHash(j.ethTxHash)}
                    </a>
                </div>
            )}
            {j.rsqHtlcId && (
                <div className="text-[10px] text-text-muted">
                    RQETH HTLC:{" "}
                    <span className="font-mono">{j.rsqHtlcId}</span>
                </div>
            )}

            {err && (
                <div className="text-accent-ask text-xs mt-2 font-mono">
                    {err}
                </div>
            )}

            <div className="flex items-center gap-2 mt-3">
                {needsUserAction(j) && (
                    <button
                        onClick={onAction}
                        disabled={acting || (!provider && needsEthProvider(j))}
                        className="bg-accent-primary text-bg-base text-xs font-semibold px-3 py-1.5 rounded disabled:opacity-50"
                    >
                        {acting ? "Working..." : nextActionLabel(j)}
                    </button>
                )}
                {canEthRefund && (
                    <button
                        onClick={onEthRefund}
                        disabled={refunding}
                        className="bg-accent-primary text-bg-base text-xs font-semibold px-3 py-1.5 rounded disabled:opacity-50"
                    >
                        {refunding ? "Refunding..." : "Refund ETH"}
                    </button>
                )}
                <button
                    onClick={() => {
                        if (fundsAtRisk && !expired) {
                            setConfirmAbort(true);
                        } else {
                            void job.removeJob(j.id);
                        }
                    }}
                    className="text-xs text-text-muted hover:text-accent-ask ml-auto"
                >
                    abort
                </button>
            </div>

            {/* Confirm-abort warning: surfaces the refund timeline so users
                know what to expect before walking away from locked funds. */}
            {confirmAbort && (
                <div className="mt-3 border border-accent-ask/40 bg-accent-ask/5 rounded p-3 text-[11px] leading-relaxed">
                    <div className="font-semibold text-accent-ask mb-1">
                        Are you sure?
                    </div>
                    {j.direction === "withdraw" ? (
                        <div className="text-text-muted">
                            Your RQETH is locked on R-Squared in HTLC{" "}
                            <span className="font-mono">
                                {j.rsqHtlcId ?? ""}
                            </span>
                            . If you abort, the chain will{" "}
                            <span className="text-text-primary">
                                automatically refund your RQETH to your account
                                in {formatDuration(timelockSeconds)}
                            </span>{" "}
                            (when the timelock expires at{" "}
                            {new Date(
                                j.timelockUnix * 1000
                            ).toLocaleString()}
                            ). No further action is needed from you. The
                            R-Squared chain fee already paid is not refundable.
                        </div>
                    ) : (
                        <div className="text-text-muted">
                            Your ETH is locked in the deposit HTLC on Ethereum.
                            After the timelock expires in{" "}
                            <span className="text-text-primary">
                                {formatDuration(timelockSeconds)}
                            </span>{" "}
                            (at{" "}
                            {new Date(
                                j.timelockUnix * 1000
                            ).toLocaleString()}
                            ), come back here and click{" "}
                            <span className="text-text-primary">Refund ETH</span>{" "}
                            to sign the refund transaction with your wallet.
                            Ethereum gas already paid is not refundable.
                        </div>
                    )}
                    <div className="flex items-center gap-2 mt-3">
                        <button
                            onClick={() => {
                                setConfirmAbort(false);
                                void job.removeJob(j.id);
                            }}
                            className="bg-accent-ask/80 text-bg-base text-xs font-semibold px-3 py-1.5 rounded"
                        >
                            Abort anyway
                        </button>
                        <button
                            onClick={() => setConfirmAbort(false)}
                            className="text-xs text-text-muted"
                        >
                            Keep going
                        </button>
                    </div>
                </div>
            )}

            {/* Timelock-expired help text */}
            {expired && !isComplete(j) && j.phase !== "refunded" && (
                <div className="text-[11px] text-text-muted mt-3 leading-relaxed border border-bg-border rounded p-3">
                    {j.direction === "withdraw" ? (
                        <>
                            The HTLC timelock has expired. The R-Squared chain
                            should auto-refund your RQETH to{" "}
                            <span className="font-mono">
                                {j.rsquaredAccount}
                            </span>{" "}
                            within a few minutes if EES did not redeem in time.
                            Check your account balance — no further action is
                            needed from you.
                        </>
                    ) : (
                        <>
                            The HTLC timelock has expired. Click{" "}
                            <span className="text-text-primary">Refund ETH</span>{" "}
                            above to recover your locked ETH back to{" "}
                            <span className="font-mono">
                                {shortHash(j.ethAddress)}
                            </span>
                            . This is a single MetaMask signature; you pay only
                            Ethereum gas.
                        </>
                    )}
                </div>
            )}

            {refundTx && (
                <div className="text-[10px] text-accent-primary mt-2">
                    Refund tx submitted:{" "}
                    <a
                        href={explorerEthTx(refundTx)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent-primary hover:underline font-mono"
                    >
                        {shortHash(refundTx)}
                    </a>
                </div>
            )}
        </div>
    );
}

function PhaseTracker({job: j}: {job: job.BridgeJobPublic}) {
    const steps = j.direction === "deposit" ? DEPOSIT_STEPS : WITHDRAW_STEPS;
    const currentIdx = steps.findIndex((s) => s.phase === j.phase);
    return (
        <div className="flex flex-col gap-1">
            {steps.map((s, i) => {
                const done = i < currentIdx || j.phase === s.phase && isPhaseTerminal(j.phase);
                const active = i === currentIdx && !isPhaseTerminal(j.phase);
                return (
                    <div
                        key={s.phase}
                        className={
                            "text-xs flex items-center gap-2 " +
                            (done
                                ? "text-accent-primary"
                                : active
                                ? "text-text-primary"
                                : "text-text-muted")
                        }
                    >
                        <span className="font-mono w-4">
                            {done ? "✓" : active ? "·" : "○"}
                        </span>
                        <span>{s.label}</span>
                    </div>
                );
            })}
        </div>
    );
}

const DEPOSIT_STEPS: {phase: job.BridgePhase; label: string}[] = [
    {phase: "created", label: "Generate secret"},
    {phase: "deposit:secret_saved", label: "Notify EES"},
    {phase: "deposit:ees_submitted", label: "Submit ETH HTLC"},
    {phase: "deposit:eth_htlc_pending", label: "Wait for Ethereum confirmations"},
    {phase: "deposit:eth_htlc_confirming", label: "Confirming ETH HTLC"},
    {phase: "deposit:eth_htlc_confirmed", label: "Await EES handoff"},
    {phase: "deposit:rsq_htlc_waiting", label: "Wait for R-Squared HTLC mirror"},
    {phase: "deposit:rsq_htlc_ready", label: "Redeem on R-Squared"},
    {phase: "deposit:rsq_redeem_pending", label: "Confirm R-Squared redemption"},
    {phase: "deposit:complete", label: "Complete"}
];

const WITHDRAW_STEPS: {phase: job.BridgePhase; label: string}[] = [
    {phase: "created", label: "Generate secret"},
    {phase: "withdraw:secret_saved", label: "Lock RQETH in HTLC"},
    {phase: "withdraw:rsq_htlc_pending", label: "Confirm RQETH HTLC on-chain"},
    {phase: "withdraw:rsq_htlc_confirmed", label: "Notify EES"},
    {phase: "withdraw:ees_submitted", label: "Wait for EES to mirror to Ethereum"},
    {phase: "withdraw:eth_htlc_waiting", label: "Await ETH HTLC from EES"},
    {phase: "withdraw:eth_htlc_ready", label: "Redeem on Ethereum"},
    {phase: "withdraw:eth_withdraw_pending", label: "Confirm ETH redemption"},
    {phase: "withdraw:complete", label: "Complete"}
];

function isPhaseTerminal(phase: job.BridgePhase): boolean {
    return (
        phase === "deposit:complete" ||
        phase === "withdraw:complete" ||
        phase === "refunded" ||
        phase === "error"
    );
}

function isComplete(j: job.BridgeJobPublic): boolean {
    return j.phase === "deposit:complete" || j.phase === "withdraw:complete";
}

function needsUserAction(j: job.BridgeJobPublic): boolean {
    return (
        j.phase === "created" ||
        j.phase === "deposit:secret_saved" ||
        j.phase === "deposit:ees_submitted" ||
        j.phase === "deposit:rsq_htlc_ready" ||
        j.phase === "withdraw:eth_htlc_ready"
    );
}

function needsEthProvider(j: job.BridgePhase | job.BridgeJobPublic): boolean {
    const phase = typeof j === "string" ? j : j.phase;
    return (
        phase === "deposit:secret_saved" ||
        phase === "deposit:ees_submitted" ||
        phase === "withdraw:eth_htlc_ready"
    );
}

function nextActionLabel(j: job.BridgeJobPublic): string {
    switch (j.phase) {
        case "created":
            return j.direction === "deposit"
                ? "Submit ETH HTLC"
                : "Lock RQETH";
        case "deposit:secret_saved":
        case "deposit:ees_submitted":
            return "Submit ETH HTLC";
        case "deposit:rsq_htlc_ready":
            return "Redeem RQETH";
        case "withdraw:eth_htlc_ready":
            return "Redeem ETH";
        default:
            return "Continue";
    }
}

function formatDuration(secs: number): string {
    if (secs <= 0) return "0s";
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
}

// --- state machine: deposit ------------------------------------------------

async function runDepositStep1(
    j: job.BridgeJobPublic,
    secret: SecretPair,
    settings: ees.EesSettings,
    provider: Eip1193Provider,
    fromEth: string,
    amountWei: bigint
): Promise<void> {
    // Tell EES we intend to deposit (so it knows the hashlock and prepares the
    // R-Squared HTLC mirror). EES returns a sessionId which is the key for
    // every subsequent status poll — if we lose it we cannot ask EES about
    // the request anymore.
    const sessionId = await ees.submitDeposit({
        rsquaredAccount: j.rsquaredAccount,
        hashLock: secret.hashlockHex
    });
    await job.updateJob(j.id, {
        phase: "deposit:ees_submitted",
        eesSessionId: sessionId
    });

    // Submit the ETH HTLC.
    // IMPORTANT: msg.value = amountWei ONLY — do NOT add the contract's getFee()
    // on top. The deposit contract is `payable` and locks the entire msg.value
    // 1:1 in the HTLC. EES matches the on-chain HTLC by hashlock and expects
    // the locked amount to be exactly what the user intends to deposit. The
    // official R-Squared portal sends `value: t.value` (the typed amount) and
    // does not add any fee. Adding fee here caused EES to silently drop sessions.
    const txHash = await eth.newContract({
        provider,
        from: fromEth,
        contractAddress: settings.deposit_contract_address,
        receiver: settings.receiver_address,
        hashlockHex: secret.hashlockHex,
        timelockSeconds: BigInt(j.timelockUnix),
        valueWei: amountWei
    });
    await job.updateJob(j.id, {
        phase: "deposit:eth_htlc_pending",
        ethTxHash: txHash
    });
}

// --- state machine: withdraw ----------------------------------------------

async function runWithdrawStep1(
    j: job.BridgeJobPublic,
    secret: SecretPair,
    settings: ees.EesSettings,
    fromAccountId: string,
    activeWif: string,
    ethAddress: string
): Promise<void> {
    // Withdraw lockstep: user locks RQETH in an R-Squared HTLC first,
    // beneficiary = EES account 1.2.108. Then EES mirrors it to Ethereum.
    // User redeems the Ethereum side with the same preimage.

    // UNITS: EES /withdraw body uses TYPED decimal values (e.g. "0.01"),
    // NOT chain-unit integers. EES internally multiplies by 10^precision
    // (= 10^8 for RQETH) when comparing the on-chain operations to the
    // session's expected values.
    //
    // FEE: rqeth_withdrawal_fee is a FLAT amount in RQETH (= 0.015), NOT a
    // percentage. The fee is paid as a SEPARATE transfer op INSIDE the same
    // signed transaction as the HTLC — NOT folded into the HTLC amount. This
    // is exactly how the official RQRX portal builds the withdraw tx (see
    // its `withdraw()` use case: one TransactionBuilder, two add_type_ops:
    // [0] transfer fee -> EES, [1] htlc_create amount -> EES).
    //
    // For a 0.01 RQETH withdraw with 0.015 RQETH flat fee, the on-chain
    // footprint is:
    //   - Transfer:  user -> EES   0.01500000 RQETH (1,500,000 chain units)
    //   - HTLC:      user -> EES   0.01000000 RQETH (1,000,000 chain units)
    //                hashlock + claim_period_seconds = 60 * withdraw_timelock
    //
    // Caller is expected to gate amount >= fee + buffer in the form; under
    // ~0.02 RQETH the fee exceeds proceeds and the withdraw is uneconomical.
    const amountTyped = j.amountEth; // "0.01" typed decimal (RQETH precision 8)
    const feeTyped = settings.rqeth_withdrawal_fee.toString(); // "0.015"

    const RQETH_PRECISION = 8n;
    const SCALE = 10n ** RQETH_PRECISION;
    function typedToChain(t: string): bigint {
        const [whole, frac = ""] = t.split(".");
        const fracPadded = (frac + "00000000").slice(0, 8);
        return BigInt(whole) * SCALE + BigInt(fracPadded);
    }
    const amountChain = typedToChain(amountTyped).toString();
    const feeChain = typedToChain(feeTyped).toString();

    // ORDER MATTERS: official portal calls POST /withdraw FIRST, gets the
    // sessionId, THEN broadcasts the on-chain transfer+htlc tx. EES uses
    // /withdraw to register a pending session keyed on (account, amount,
    // ethAddr) and only then starts watching the R-Squared chain. If the
    // HTLC lands before the session exists, EES has nothing to attach it to
    // and silently ignores it — which is what we saw with HTLC 1.16.612.
    const sessionId = await ees.submitWithdraw({
        rsquaredAccount: j.rsquaredAccount,
        amountToPayInRQETH: amountTyped, // typed decimal, not chain units
        addressOfUserInEthereum: ethAddress,
        withdrawalFeeAmount: feeTyped,    // typed decimal, FLAT fee in RQETH
        withdrawalFeeCurrency: "RQETH"
    });
    await job.updateJob(j.id, {
        phase: "withdraw:ees_submitted",
        eesSessionId: sessionId
    });

    // Atomic on-chain step: transfer fee + create HTLC in ONE signed tx,
    // mirroring the official portal's withdraw() use case exactly.
    const created = await createWithdrawTransferAndHtlc({
        fromAccountId,
        eesAccountId: settings.rsquared_ees_account,
        feeAmountChain: feeChain,           // 0.015 RQETH in chain units
        withdrawAmountChain: amountChain,   // 0.01 RQETH in chain units (NO fee added)
        rqethAssetId: RQETH_ASSET_ID,
        hashlockHex: secret.hashlockHex,
        preimageSize: 32,
        claimPeriodSeconds: settings.withdraw_timelock * 60,
        activeWif
    });

    await job.updateJob(j.id, {
        phase: "withdraw:rsq_htlc_confirmed",
        rsqHtlcId: created.htlcId ?? undefined,
        rsqRedeemTxId: created.txId ?? undefined
    });
}

// --- state machine: poller advances jobs through wait phases ---------------

async function advanceJob(
    j: job.BridgeJobPublic,
    settings: ees.EesSettings,
    provider: Eip1193Provider | null,
    accountId: string | null,
    activeWif: string | null,
    requireUserAction = false
): Promise<void> {
    switch (j.phase) {
        case "deposit:eth_htlc_pending": {
            if (!provider || !j.ethTxHash) return;
            const r = await eth.getReceipt(provider, j.ethTxHash);
            if (!r) return; // still pending
            if (r.status !== 1n) {
                await job.updateJob(j.id, {
                    phase: "error",
                    errorMessage: "Ethereum HTLC tx reverted"
                });
                return;
            }
            await job.updateJob(j.id, {
                phase: "deposit:eth_htlc_confirmed",
                ethContractId: r.contractId ?? undefined
            });
            return;
        }
        case "deposit:eth_htlc_confirmed":
        case "deposit:rsq_htlc_waiting": {
            // Poll the R-Squared chain directly for the matching HTLC. EES
            // creates an HTLC where `to` is the user, with the same hashlock
            // we registered when calling POST /deposit. Once we see it, the
            // user can redeem with the preimage.
            if (!accountId) return;
            await job.updateJob(j.id, {phase: "deposit:rsq_htlc_waiting"});
            try {
                const htlc = await findHtlcByHashlock(accountId, j.hashlockHex);
                if (!htlc) return; // not yet mirrored, keep waiting
                await job.updateJob(j.id, {
                    phase: "deposit:rsq_htlc_ready",
                    rsqHtlcId: htlc.id
                });
            } catch {
                // Transient chain RPC error — retry on next poll tick.
                return;
            }
            return;
        }
        case "deposit:rsq_htlc_ready": {
            if (!requireUserAction) return;
            if (!accountId || !activeWif) return;
            const secret = job.getJobSecret(j.id);
            if (!secret) {
                await job.updateJob(j.id, {
                    phase: "error",
                    errorMessage: "Lost secret for deposit"
                });
                return;
            }
            // If we somehow lost the htlc id, recover it from the chain.
            let rsqHtlcId = j.rsqHtlcId;
            if (!rsqHtlcId) {
                const htlc = await findHtlcByHashlock(
                    accountId,
                    j.hashlockHex
                );
                if (!htlc) {
                    await job.updateJob(j.id, {
                        phase: "deposit:rsq_htlc_waiting"
                    });
                    return;
                }
                rsqHtlcId = htlc.id;
                await job.updateJob(j.id, {rsqHtlcId});
            }
            // Redeem the R-Squared HTLC by revealing the preimage. This is
            // signed by the user's in-memory active WIF — no browser wallet
            // popup needed on this side.
            await redeemHtlc({
                htlcId: rsqHtlcId,
                redeemerAccountId: accountId,
                preimageHex: secret.preimageHex,
                feeAssetId: RQETH_ASSET_ID,
                activeWif
            });
            await job.updateJob(j.id, {
                phase: "deposit:rsq_redeem_pending"
            });
            return;
        }
        case "deposit:rsq_redeem_pending": {
            // The htlc_redeem op completes synchronously when broadcast()
            // resolves — by the time we get here it's been included.
            // Confirm by re-fetching the HTLC and seeing it gone (consumed
            // HTLCs are pruned from the index).
            if (!accountId) return;
            const htlc = await findHtlcByHashlock(accountId, j.hashlockHex);
            if (htlc) return; // still indexed — likely just block-lag, retry
            await job.updateJob(j.id, {phase: "deposit:complete"});
            return;
        }
        case "withdraw:rsq_htlc_confirmed":
        case "withdraw:ees_submitted": {
            if (!provider) return;
            if (!j.eesSessionId) {
                await job.updateJob(j.id, {
                    phase: "error",
                    errorMessage:
                        "Lost EES session id; cannot query withdraw status. " +
                        "Your RQETH HTLC will auto-refund when the timelock expires."
                });
                return;
            }
            const ethContractId = await ees.getWithdrawExternalContractId(
                j.eesSessionId
            );
            if (!ethContractId) {
                await job.updateJob(j.id, {phase: "withdraw:ees_submitted"});
                return;
            }
            await job.updateJob(j.id, {
                phase: "withdraw:eth_htlc_ready",
                ethContractId
            });
            return;
        }
        case "withdraw:eth_htlc_ready": {
            if (!requireUserAction) return;
            if (!provider) return;
            const secret = job.getJobSecret(j.id);
            if (!secret || !j.ethContractId) {
                await job.updateJob(j.id, {
                    phase: "error",
                    errorMessage:
                        "Missing secret or contract id; cannot redeem ETH"
                });
                return;
            }
            const accounts = (await provider.request({
                method: "eth_accounts"
            })) as string[];
            const from = accounts[0];
            if (!from) {
                await job.updateJob(j.id, {
                    phase: "error",
                    errorMessage:
                        "No Ethereum account connected; reconnect wallet"
                });
                return;
            }
            const txHash = await eth.withdraw(
                provider,
                from,
                settings.withdraw_contract_address,
                j.ethContractId,
                secret.preimageHex
            );
            await job.updateJob(j.id, {
                phase: "withdraw:eth_withdraw_pending",
                ethTxHash: txHash
            });
            return;
        }
        case "withdraw:eth_withdraw_pending": {
            if (!provider || !j.ethTxHash) return;
            const r = await eth.getReceipt(provider, j.ethTxHash);
            if (!r) return;
            if (r.status !== 1n) {
                await job.updateJob(j.id, {
                    phase: "error",
                    errorMessage: "Ethereum withdraw tx reverted"
                });
                return;
            }
            await job.updateJob(j.id, {phase: "withdraw:complete"});
            return;
        }
    }
}

// Suppress unused-import warnings for symbols only referenced in case the
// caller decides to extend the panel.
void deriveHashlock;
void getChainId;
void redeemHtlc;
void toChainUnits;
void fromChainUnits;
void RQETH_PRECISION;
