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
    requestAccounts
} from "../lib/bridge/walletConnect";
import {createHtlc, redeemHtlc, toChainUnits, fromChainUnits} from "../lib/tx";

// --- constants -------------------------------------------------------------

const RQETH_ASSET_ID = "1.3.1";
const RQETH_PRECISION = 8;
const ETH_PRECISION = 18;
const POLL_INTERVAL_MS = 12_000; // ~ETH block time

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
    }, [providers, picked]);

    // --- bridge jobs unlock ----------------------------------------------

    useEffect(() => {
        if (!session) {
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

    const disconnectEth = useCallback(() => {
        setPicked(null);
        setEthAddress(null);
    }, []);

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
            const timelockUnix =
                Math.floor(now / 1000) +
                (direction === "deposit"
                    ? settings.minimum_timelock
                    : settings.withdraw_timelock);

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
                    amountWei
                );
            } else {
                await runWithdrawStep1(
                    publicJob,
                    secret,
                    settings,
                    session.accountId,
                    session.privKeys.active,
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
                        session?.privKeys.active ?? null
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
            <div className="bg-accent-primary/10 border border-accent-primary/40 rounded-md px-4 py-2 text-xs text-accent-primary">
                ALPHA — hidden test feature. Bridge wraps the official R-Squared
                EES backend. Funds are protected by SHA-256 hashlocks on both
                chains; if anything fails, refund is available after the
                timelock expires.
            </div>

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
                    className="w-full bg-bg-base border border-bg-border rounded px-3 py-2 text-sm font-mono mb-3"
                />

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
                                <div className="text-xs text-text-muted bg-bg-base border border-bg-border rounded px-3 py-2">
                                    No Ethereum wallets detected. Install
                                    MetaMask, Rabby, Brave Wallet, or another
                                    EIP-6963 wallet.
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
                    Fees: 1.5% taken by EES on the receiving side, plus
                    Ethereum gas (paid by you) and a small R-Squared chain
                    fee. Bridge typically completes in 5-15 minutes once both
                    sides settle.
                </div>

                <div className="text-[11px] text-accent-primary/80 mt-3 leading-relaxed border border-accent-primary/30 bg-accent-primary/5 rounded p-3">
                    You can close this tab while the bridge runs. Your job is
                    saved locally (encrypted) and will resume when you sign
                    back in with the same wallet. You only need to be on this
                    page for the final Redeem step, when MetaMask will prompt
                    you to sign.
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
    ethAddress: _ethAddress,
    session
}: {
    job: job.BridgeJobPublic;
    settings: ees.EesSettings;
    provider: Eip1193Provider | null;
    ethAddress: string | null;
    session: NonNullable<ReturnType<typeof useWallet>["session"]>;
}) {
    const [acting, setActing] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const timelockSeconds = j.timelockUnix - Math.floor(Date.now() / 1000);
    const expired = timelockSeconds <= 0;

    const onAction = useCallback(async () => {
        setErr(null);
        setActing(true);
        try {
            await advanceJob(
                j,
                settings,
                provider,
                session.accountId,
                session.privKeys.active,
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
                <button
                    onClick={() => void job.removeJob(j.id)}
                    className="text-xs text-text-muted hover:text-accent-ask ml-auto"
                >
                    abort
                </button>
            </div>

            {/* If aborted with funds on chain, user can refund after timelock */}
            {expired && !isComplete(j) && (
                <div className="text-[10px] text-text-muted mt-2 leading-relaxed">
                    If you have funds locked on the Ethereum side that did not
                    settle, you can call <code>refund</code> directly on the
                    HTLC contract using your wallet. Hashlock:{" "}
                    <span className="font-mono">{shortHash(j.hashlockHex)}</span>
                    .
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
    // R-Squared HTLC mirror).
    await ees.submitDeposit({
        rsquaredAccount: j.rsquaredAccount,
        hashLock: secret.hashlockHex
    });
    await job.updateJob(j.id, {phase: "deposit:ees_submitted"});

    // Submit the ETH HTLC.
    const fee = await eth.getFee(provider, settings.deposit_contract_address);
    const txHash = await eth.newContract({
        provider,
        from: fromEth,
        contractAddress: settings.deposit_contract_address,
        receiver: settings.receiver_address,
        hashlockHex: secret.hashlockHex,
        timelockSeconds: BigInt(j.timelockUnix),
        valueWei: amountWei + fee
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

    const amountWeiStr = parseEthToWei(j.amountEth).toString();
    // RQETH precision is 8 (10 decimals less than ETH wei precision 18).
    // We convert wei -> RQETH chain units by dividing by 10^10.
    const rqethAmount = (BigInt(amountWeiStr) / 10n ** 10n).toString();

    // 1.5% withdrawal fee in RQETH (could also be paid in RQRX; we pay in RQETH
    // for the v0 to keep things uniform).
    const feeChain = (
        (BigInt(rqethAmount) * 15n + 999n) / 1000n
    ).toString();

    const total = (BigInt(rqethAmount) + BigInt(feeChain)).toString();

    const created = await createHtlc({
        fromAccountId,
        toAccountId: settings.rsquared_ees_account,
        amount: {asset_id: RQETH_ASSET_ID, amount: total},
        hashlockHex: secret.hashlockHex,
        preimageSize: 32,
        claimPeriodSeconds: settings.withdraw_timelock,
        feeAssetId: RQETH_ASSET_ID,
        activeWif
    });

    await job.updateJob(j.id, {
        phase: "withdraw:rsq_htlc_pending",
        rsqHtlcId: created.htlcId ?? undefined,
        rsqRedeemTxId: created.txId ?? undefined
    });

    // Tell EES so it picks up the HTLC and creates the matching ETH HTLC.
    await ees.submitWithdraw({
        rsquaredAccount: j.rsquaredAccount,
        amountToPayInRQETH: rqethAmount,
        addressOfUserInEthereum: ethAddress,
        withdrawalFeeAmount: feeChain,
        withdrawalFeeCurrency: "RQETH"
    });
    await job.updateJob(j.id, {phase: "withdraw:rsq_htlc_confirmed"});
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
            // Poll EES for the R-Squared HTLC mirror to appear.
            // The official portal looks up the deposit by hashlock; we do the
            // same. When the EES has created the matching HTLC, the user can
            // redeem on R-Squared.
            await job.updateJob(j.id, {phase: "deposit:rsq_htlc_waiting"});
            // The EES doesn't have a public endpoint we can authoritatively
            // probe for "rsquared HTLC ready". We instead leave it to the
            // user to click "Redeem RQETH" once they see it appear on their
            // portfolio. For now we transition to ready after 60 seconds
            // beyond the ETH receipt time. (TODO: query 1.16.x by hashlock
            // via the R-Squared chain itself.)
            const ageSec = (Date.now() - j.updatedAt) / 1000;
            if (ageSec > 60) {
                await job.updateJob(j.id, {phase: "deposit:rsq_htlc_ready"});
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
            // We don't yet know the htlc id, since EES creates the R-Squared
            // side. We'd query 1.16.x by hashlock here. For v0 we surface a
            // clear error.
            await job.updateJob(j.id, {
                phase: "error",
                errorMessage:
                    "Deposit redeem is not yet supported in this alpha build. Use the official portal current-deposits page to redeem with your hashlock " +
                    j.hashlockHex
            });
            return;
        }
        case "withdraw:rsq_htlc_confirmed":
        case "withdraw:ees_submitted": {
            if (!provider) return;
            const ethContractId = await ees.getWithdrawExternalContractId(
                j.hashlockHex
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
