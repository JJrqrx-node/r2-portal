// Wallet tab — full balances + send. Shows every asset on the unlocked
// account (not just market pairs), with a prominent total, and a send form
// for transferring any held asset to another R-Squared account by name.

import {useState, useEffect, useMemo} from "react";
import BigNumber from "bignumber.js";
import type {FullAccount, AssetInfo} from "../lib/chain";
import {getAssetsByIds, getAccount} from "../lib/chain";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fromChainUnits, toChainUnits, transfer} from "../lib/tx";
import {getSession, getActiveWif} from "../lib/wallet";
import {ExtensionSigningNotice} from "./ExtensionSigningNotice";
import {fmtAmount, fmtUSD} from "../lib/format";
import {formatChainError} from "../lib/chainError";

interface Props {
    accountData: FullAccount | null;
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
    locked: boolean;
}

interface Row {
    asset: AssetInfo;
    amount: BigNumber;
    usd: BigNumber | null;
}

function rqrxUsdFrom(
    snapshot: MarketSnapshot | null,
    ethUsd: number | null
): BigNumber | null {
    if (!snapshot || ethUsd === null) return null;
    const latest = new BigNumber(snapshot.ticker.latest);
    if (latest.lte(0)) return null;
    // ticker.latest = RQETH per RQRX. RQRX/USD = (1 / RQRX-in-RQETH) * ETH/USD
    return new BigNumber(1).div(latest).times(ethUsd);
}

function priceFor(
    symbol: string,
    ethUsd: number | null,
    rqrxUsd: BigNumber | null
): BigNumber | null {
    if (symbol === "RQETH" && ethUsd !== null) return new BigNumber(ethUsd);
    if (symbol === "RQRX" && rqrxUsd) return rqrxUsd;
    return null;
}

export function WalletPanel({accountData, snapshot, ethUsd, locked}: Props) {
    const session = getSession();

    // Resolve every asset in the balances list so we can show the user
    // every token they hold, not just the market pair.
    const [assetMap, setAssetMap] = useState<Record<string, AssetInfo>>({});
    // Stable key over balances so the effect only refires when the actual
    // set of asset_ids changes — not every 4s poll.
    const balanceIdsKey = useMemo(() => {
        if (!accountData?.balances?.length) return "";
        return Array.from(
            new Set(accountData.balances.map(b => b.asset_id))
        )
            .sort()
            .join(",");
    }, [accountData?.balances]);
    useEffect(() => {
        if (!balanceIdsKey) {
            setAssetMap({});
            return;
        }
        const ids = balanceIdsKey.split(",");
        let cancelled = false;
        getAssetsByIds(ids)
            .then(m => {
                if (!cancelled) setAssetMap(m);
            })
            .catch(() => {
                // ignore — UI degrades gracefully without the lookup
            });
        return () => {
            cancelled = true;
        };
    }, [balanceIdsKey]);

    const rqrxUsd = useMemo(
        () => rqrxUsdFrom(snapshot, ethUsd),
        [snapshot, ethUsd]
    );

    const rows: Row[] = useMemo(() => {
        if (!accountData) return [];
        return accountData.balances
            .map(b => {
                const asset = assetMap[b.asset_id];
                if (!asset) return null;
                const human = new BigNumber(
                    fromChainUnits(b.amount, asset.precision)
                );
                const price = priceFor(asset.symbol, ethUsd, rqrxUsd);
                const usd = price ? human.times(price) : null;
                return {asset, amount: human, usd};
            })
            .filter((x): x is Row => x !== null)
            .sort((a, b) => {
                const av = a.usd ? a.usd.toNumber() : 0;
                const bv = b.usd ? b.usd.toNumber() : 0;
                if (bv !== av) return bv - av;
                return a.asset.symbol.localeCompare(b.asset.symbol);
            });
    }, [accountData, assetMap, ethUsd, rqrxUsd]);

    const totalUsd = useMemo(() => {
        return rows.reduce(
            (acc, r) => (r.usd ? acc.plus(r.usd) : acc),
            new BigNumber(0)
        );
    }, [rows]);

    // --- Send form state -----------------------------------------------
    const defaultAssetId = rows[0]?.asset.id || "";
    const [selectedAssetId, setSelectedAssetId] = useState<string>("");
    useEffect(() => {
        if (!selectedAssetId && defaultAssetId) setSelectedAssetId(defaultAssetId);
    }, [defaultAssetId, selectedAssetId]);

    const [recipient, setRecipient] = useState("");
    const [amountInput, setAmountInput] = useState("");
    const [sending, setSending] = useState(false);
    const [sendError, setSendError] = useState<string | null>(null);
    const [sendOk, setSendOk] = useState<{txId: string; to: string} | null>(null);

    // --- Recipient resolution ------------------------------------------
    // Resolve the typed account name against the chain so we never broadcast
    // a transfer to a non-existent account (the chain would reject with a
    // verbose error after the fact). Debounced 400ms, race-safe.
    type RecipientStatus =
        | {kind: "idle"}
        | {kind: "invalid-format"; reason: string}
        | {kind: "checking"}
        | {kind: "valid"; accountId: string}
        | {kind: "not-found"}
        | {kind: "rpc-error"; message: string};
    const [recipientStatus, setRecipientStatus] = useState<RecipientStatus>({
        kind: "idle"
    });

    // Lightweight format check for *lookup* (different from signup which
    // also enforces the "cheap name" rule). Any pre-existing chain account
    // is a valid send target, including premium pure-letter names.
    const validateRecipientFormat = (name: string): string | null => {
        if (!name) return null; // idle
        if (name.length < 3) return "Account names are at least 3 characters";
        if (name.length > 63) return "Account names are at most 63 characters";
        if (!/^[a-z]/.test(name)) return "Must start with a lowercase letter";
        if (!/^[a-z0-9-]+$/.test(name)) {
            return "Lowercase letters, digits, and dashes only";
        }
        if (name.endsWith("-")) return "Cannot end with a dash";
        if (name.includes("--")) return "No double dashes";
        return null;
    };

    useEffect(() => {
        const name = recipient.trim().toLowerCase();
        if (!name) {
            setRecipientStatus({kind: "idle"});
            return;
        }
        const formatErr = validateRecipientFormat(name);
        if (formatErr) {
            setRecipientStatus({kind: "invalid-format", reason: formatErr});
            return;
        }
        // Show checking immediately so the UI doesn't briefly say "unknown".
        setRecipientStatus({kind: "checking"});
        let cancelled = false;
        const t = setTimeout(async () => {
            try {
                const acct = await getAccount(name);
                if (cancelled) return;
                if (acct && acct.id) {
                    setRecipientStatus({kind: "valid", accountId: acct.id});
                } else {
                    setRecipientStatus({kind: "not-found"});
                }
            } catch (e) {
                if (cancelled) return;
                setRecipientStatus({
                    kind: "rpc-error",
                    message: (e as Error).message || "Lookup failed"
                });
            }
        }, 400);
        return () => {
            cancelled = true;
            clearTimeout(t);
        };
    }, [recipient]);

    const selectedRow = rows.find(r => r.asset.id === selectedAssetId) || null;

    // Reserve a buffer for the network fee when paying fees in the same asset
    // we're sending. Without this, "Send max" leaves zero behind and the
    // chain rejects with "Insufficient Balance ... required 0.87 RQRX".
    // The actual fee is ~0.87 RQRX for a transfer; we reserve 1 RQRX to be
    // safe and only on RQRX (since that's our fee-paying asset).
    const FEE_RESERVE_RQRX = 1; // RQRX held back when sending RQRX-max
    const onMax = () => {
        if (!selectedRow) return;
        const isRqrx = selectedRow.asset.id === "1.3.0";
        const reserve = isRqrx ? FEE_RESERVE_RQRX : 0;
        const max = BigNumber.max(
            selectedRow.amount.minus(reserve),
            0
        );
        setAmountInput(max.toFixed(selectedRow.asset.precision));
    };

    const onSend = async () => {
        setSendError(null);
        setSendOk(null);
        if (!session) {
            setSendError("Wallet locked");
            return;
        }
        if (session.source === "extension") {
            setSendError(
                "Sending from the R2 Wallet extension is coming. Sign in with your brain key to send today."
            );
            return;
        }
        if (!selectedRow) {
            setSendError("Pick an asset");
            return;
        }
        const name = recipient.trim().toLowerCase();
        if (!name) {
            setSendError("Recipient required");
            return;
        }
        // Resolve the recipient one more time at submit so we never broadcast
        // a transfer to a non-existent account, even if the user clicks Send
        // before the debounced effect finishes.
        let resolvedAccountId: string | null = null;
        if (
            recipientStatus.kind === "valid" &&
            // Make sure the cached status matches the current input — the user
            // could have edited after the last successful lookup.
            recipient.trim().toLowerCase() === name
        ) {
            resolvedAccountId = recipientStatus.accountId;
        } else {
            const formatErr = validateRecipientFormat(name);
            if (formatErr) {
                setSendError(formatErr);
                return;
            }
            try {
                const acct = await getAccount(name);
                if (!acct || !acct.id) {
                    setSendError(
                        `Account "${name}" does not exist on R-Squared`
                    );
                    setRecipientStatus({kind: "not-found"});
                    return;
                }
                resolvedAccountId = acct.id;
                setRecipientStatus({kind: "valid", accountId: acct.id});
            } catch (e) {
                setSendError(
                    `Could not verify recipient: ${(e as Error).message || "RPC error"}`
                );
                return;
            }
        }
        // Self-send sanity: chain allows it but it's almost certainly a
        // mistake. Warn (don't block) by surfacing through sendError so the
        // user has to confirm by clicking Send again — only the first click
        // sets the warning; the second proceeds.
        if (resolvedAccountId === session.accountId && !sendError) {
            setSendError(
                "This is your own account. Click Send again to confirm."
            );
            return;
        }
        const amt = new BigNumber(amountInput);
        if (amt.isNaN() || amt.lte(0)) {
            setSendError("Enter a positive amount");
            return;
        }
        if (amt.gt(selectedRow.amount)) {
            setSendError(
                `Insufficient ${selectedRow.asset.symbol} balance`
            );
            return;
        }
        // Pre-flight fee-aware check. We always pay fees in RQRX. If the
        // user is sending RQRX, they need to leave at least ~1 RQRX behind
        // for the fee; sending the full balance would fail with a verbose
        // chain error. Catch it here with a clear message.
        if (selectedRow.asset.id === "1.3.0") {
            const remaining = selectedRow.amount.minus(amt);
            if (remaining.lt(FEE_RESERVE_RQRX)) {
                setSendError(
                    `Leave at least ${FEE_RESERVE_RQRX} RQRX in your wallet to cover the network fee. Try “Max” to auto-reserve.`
                );
                return;
            }
        } else {
            // Sending RQETH (or any non-RQRX asset): fees still paid in
            // RQRX, so we need a non-zero RQRX balance.
            const rqrxRow = rows.find(r => r.asset.id === "1.3.0");
            const rqrxBal = rqrxRow ? rqrxRow.amount : new BigNumber(0);
            if (rqrxBal.lt(FEE_RESERVE_RQRX)) {
                setSendError(
                    `You need at least ${FEE_RESERVE_RQRX} RQRX in your wallet to pay the network fee.`
                );
                return;
            }
        }

        try {
            setSending(true);
            const chainAmount = toChainUnits(
                amt.toFixed(selectedRow.asset.precision),
                selectedRow.asset.precision
            );
            const activeWif = getActiveWif(session);
            if (!activeWif) {
                setSendError(
                    "Sending from the R2 Wallet extension is coming. Sign in with your brain key to send."
                );
                return;
            }
            const result = await transfer({
                fromAccountId: session.accountId,
                toAccountName: name,
                amount: {
                    asset_id: selectedRow.asset.id,
                    amount: chainAmount
                },
                // Use the asset being sent to pay fees if possible; the
                // network will reject and we'll fall back to RQRX. For
                // simplicity pay in RQRX always since every account holds
                // at least some.
                feeAssetId: "1.3.0",
                activeWif
            });
            setSendOk({txId: result.txId || "(pending)", to: name});
            setAmountInput("");
            setRecipient("");
        } catch (e) {
            setSendError(formatChainError(e));
        } finally {
            setSending(false);
        }
    };

    if (locked) {
        // When no wallet is unlocked, the LoginPanel above already prompts
        // the user to create or sign in to a wallet. Rendering a second
        // "Wallet — Unlock a wallet to view balances and send" card here
        // is redundant, so hide it entirely.
        return null;
    }

    return (
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            {/* --- Balances card --- */}
            <div className="bg-bg-panel border border-bg-border rounded-lg p-5">
                <div className="flex items-baseline justify-between mb-1">
                    <div>
                        <div className="text-text-muted text-[10px] uppercase tracking-wider">
                            Wallet · {session?.name}
                        </div>
                        <div className="text-text-primary font-semibold text-base">
                            Total value
                        </div>
                    </div>
                    <div className="text-accent-primary font-mono text-2xl">
                        {fmtUSD(totalUsd)}
                    </div>
                </div>
                <div className="border-t border-bg-border my-4" />
                {!accountData ? (
                    <div className="text-text-muted text-sm">Loading…</div>
                ) : (accountData.balances?.length ?? 0) === 0 ? (
                    <div className="text-text-muted text-sm">
                        This account holds no assets yet.
                    </div>
                ) : rows.length === 0 ? (
                    <div className="text-text-muted text-sm">
                        Loading asset metadata…
                    </div>
                ) : (
                    <ul className="space-y-3">
                        {rows.map(r => (
                            <li
                                key={r.asset.id}
                                className="flex items-center justify-between"
                            >
                                <div>
                                    <div className="text-text-primary font-mono text-sm">
                                        {r.asset.symbol}
                                    </div>
                                    <div className="text-text-muted text-[10px] font-mono">
                                        {r.asset.id}
                                    </div>
                                </div>
                                <div className="text-right">
                                    <div className="font-mono text-sm text-text-primary">
                                        {fmtAmount(
                                            r.amount.toFixed(
                                                Math.min(r.asset.precision, 8)
                                            ),
                                            Math.min(r.asset.precision, 8)
                                        )}{" "}
                                        {r.asset.symbol}
                                    </div>
                                    <div className="text-text-muted text-[11px] font-mono">
                                        {r.usd ? fmtUSD(r.usd) : "—"}
                                    </div>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {/* --- Send card --- */}
            <div className="bg-bg-panel border border-bg-border rounded-lg p-5">
                <div className="text-text-primary font-semibold text-base mb-3">
                    Send
                </div>
                <div className="space-y-3">
                    <label className="block">
                        <span className="text-text-muted text-[11px] uppercase tracking-wider">
                            Asset
                        </span>
                        <select
                            className="mt-1 w-full bg-bg-base border border-bg-border rounded px-3 py-2 text-text-primary text-sm font-mono"
                            value={selectedAssetId}
                            onChange={e => setSelectedAssetId(e.target.value)}
                            disabled={sending || rows.length === 0}
                        >
                            {rows.length === 0 && (
                                <option value="">(no assets)</option>
                            )}
                            {rows.map(r => (
                                <option key={r.asset.id} value={r.asset.id}>
                                    {r.asset.symbol}{"  "}
                                    {fmtAmount(
                                        r.amount.toFixed(
                                            Math.min(r.asset.precision, 8)
                                        ),
                                        Math.min(r.asset.precision, 8)
                                    )}
                                </option>
                            ))}
                        </select>
                    </label>

                    <label className="block">
                        <span className="text-text-muted text-[11px] uppercase tracking-wider">
                            Recipient account
                        </span>
                        <input
                            type="text"
                            value={recipient}
                            onChange={e => setRecipient(e.target.value)}
                            placeholder="e.g. jj-r2"
                            className={`mt-1 w-full bg-bg-base border rounded px-3 py-2 text-text-primary text-sm font-mono focus:outline-none ${
                                recipientStatus.kind === "valid"
                                    ? "border-accent-bid focus:border-accent-bid"
                                    : recipientStatus.kind === "not-found" ||
                                      recipientStatus.kind === "invalid-format" ||
                                      recipientStatus.kind === "rpc-error"
                                    ? "border-accent-ask focus:border-accent-ask"
                                    : "border-bg-border focus:border-accent-primary"
                            }`}
                            disabled={sending}
                            spellCheck={false}
                            autoCapitalize="none"
                            autoCorrect="off"
                        />
                        {recipientStatus.kind === "checking" && (
                            <div className="mt-1 text-text-muted text-[11px] font-mono">
                                checking…
                            </div>
                        )}
                        {recipientStatus.kind === "valid" && (
                            <div className="mt-1 text-accent-bid text-[11px] font-mono">
                                ✓ found ({recipientStatus.accountId})
                            </div>
                        )}
                        {recipientStatus.kind === "not-found" && (
                            <div className="mt-1 text-accent-ask text-[11px] font-mono">
                                account does not exist on R-Squared
                            </div>
                        )}
                        {recipientStatus.kind === "invalid-format" && (
                            <div className="mt-1 text-accent-ask text-[11px] font-mono">
                                {recipientStatus.reason}
                            </div>
                        )}
                        {recipientStatus.kind === "rpc-error" && (
                            <div className="mt-1 text-accent-ask text-[11px] font-mono">
                                could not verify: {recipientStatus.message}
                            </div>
                        )}
                    </label>

                    <label className="block">
                        <span className="flex items-center justify-between text-text-muted text-[11px] uppercase tracking-wider">
                            <span>Amount</span>
                            <button
                                type="button"
                                onClick={onMax}
                                className="text-accent-primary hover:underline normal-case tracking-normal text-[10px]"
                                disabled={!selectedRow || sending}
                            >
                                Max
                            </button>
                        </span>
                        <div className="mt-1 flex items-stretch">
                            <input
                                type="text"
                                inputMode="decimal"
                                value={amountInput}
                                onChange={e => setAmountInput(e.target.value)}
                                placeholder="0.00000000"
                                className="flex-1 bg-bg-base border border-bg-border rounded-l px-3 py-2 text-text-primary text-sm font-mono focus:outline-none focus:border-accent-primary"
                                disabled={sending}
                            />
                            <span className="bg-bg-base border border-l-0 border-bg-border rounded-r px-3 py-2 text-text-muted text-sm font-mono">
                                {selectedRow?.asset.symbol || ""}
                            </span>
                        </div>
                        {selectedRow && amountInput && (() => {
                            const amt = new BigNumber(amountInput);
                            const price = priceFor(
                                selectedRow.asset.symbol,
                                ethUsd,
                                rqrxUsd
                            );
                            if (amt.isNaN() || !price) return null;
                            return (
                                <div className="mt-1 text-text-muted text-[11px] font-mono">
                                    ≈ {fmtUSD(amt.times(price))}
                                </div>
                            );
                        })()}
                    </label>

                    {session?.source === "extension" && (
                        <ExtensionSigningNotice feature="Sending" />
                    )}

                    <button
                        type="button"
                        onClick={onSend}
                        disabled={
                            sending ||
                            rows.length === 0 ||
                            session?.source === "extension" ||
                            recipientStatus.kind === "invalid-format" ||
                            recipientStatus.kind === "not-found" ||
                            recipientStatus.kind === "checking"
                        }
                        className="w-full bg-accent-primary hover:bg-emerald-400 text-bg-base font-semibold py-2.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                        {sending
                            ? "Sending…"
                            : recipientStatus.kind === "checking"
                            ? "Verifying recipient…"
                            : "Send"}
                    </button>

                    {sendError && (
                        <div className="bg-accent-ask/10 border border-accent-ask/30 text-accent-ask rounded px-3 py-2 text-xs font-mono break-words">
                            {sendError}
                        </div>
                    )}
                    {sendOk && (
                        <div className="bg-accent-bid/10 border border-accent-bid/30 text-accent-bid rounded px-3 py-2 text-xs font-mono break-words">
                            Sent to {sendOk.to}
                            <div className="text-text-muted mt-1">
                                tx {sendOk.txId}
                            </div>
                        </div>
                    )}
                    <div className="text-text-muted text-[10px] leading-relaxed">
                        Transfers are signed in your browser with the active
                        key and broadcast directly to the R-Squared chain.
                        Memos are not yet supported in this view.
                    </div>
                </div>
            </div>
        </div>
    );
}
