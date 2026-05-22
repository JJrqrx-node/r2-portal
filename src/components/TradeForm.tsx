// Buy / sell limit order form. Amount is always in RQRX; price is always
// RQRX per RQETH (matches the book / chart orientation). Below the form we
// show a live USD preview so the user knows roughly what they're spending.

import {useState, useEffect} from "react";
import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import type {FullAccount} from "../lib/chain";
import {createLimitOrder, toChainUnits, fromChainUnits} from "../lib/tx";
import {getSession} from "../lib/wallet";
import {fmtUSD} from "../lib/format";

interface Props {
    snapshot: MarketSnapshot | null;
    accountData: FullAccount | null;
    ethUsd: number | null;
    locked: boolean;
    onSubmitted?: () => void;
}

type Side = "buy" | "sell";

function expirationIso(daysFromNow = 30): string {
    const d = new Date(Date.now() + daysFromNow * 86400_000);
    return d.toISOString().split(".")[0];
}

export function TradeForm({
    snapshot,
    accountData,
    ethUsd,
    locked,
    onSubmitted
}: Props) {
    const [side, setSide] = useState<Side>("buy");
    const [price, setPrice] = useState("");
    const [amount, setAmount] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [okMsg, setOkMsg] = useState<string | null>(null);

    // Pre-fill price with current ticker when it first arrives.
    useEffect(() => {
        if (snapshot && !price) {
            const latest = new BigNumber(snapshot.ticker.latest);
            if (latest.gt(0)) {
                setPrice(latest.toFixed(4));
            }
        }
    }, [snapshot, price]);

    if (!snapshot) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-muted text-sm">Loading market…</div>
            </div>
        );
    }

    const {base, quote} = snapshot;

    const priceBN = new BigNumber(price || 0);
    const amountBN = new BigNumber(amount || 0);
    const totalBN = priceBN.gt(0) ? amountBN.div(priceBN) : new BigNumber(0); // RQETH

    // USD preview: total RQETH * ethUsd.
    const totalUsd =
        ethUsd !== null ? totalBN.times(ethUsd) : null;
    // Per-unit USD for context.
    const rqrxUsdPerUnit =
        ethUsd !== null && priceBN.gt(0)
            ? new BigNumber(1).div(priceBN).times(ethUsd)
            : null;

    // Account balances for the relevant asset on this side.
    let availStr: string | null = null;
    if (accountData) {
        const targetId = side === "buy" ? quote.id : base.id;
        const targetPrec = side === "buy" ? quote.precision : base.precision;
        const bal = accountData.balances.find(b => b.asset_id === targetId);
        if (bal) {
            availStr = fromChainUnits(bal.amount, targetPrec);
        }
    }

    const canSubmit =
        !locked &&
        accountData &&
        priceBN.gt(0) &&
        amountBN.gt(0) &&
        totalBN.gt(0) &&
        !busy;

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setErr(null);
        setOkMsg(null);
        if (!canSubmit || !accountData) return;
        const session = getSession();
        if (!session) {
            setErr("Wallet locked");
            return;
        }
        setBusy(true);
        try {
            // For a buy: pay RQETH, receive RQRX.
            // For a sell: pay RQRX, receive RQETH.
            const amountChain = toChainUnits(amountBN.toFixed(base.precision), base.precision);
            const totalChain = toChainUnits(totalBN.toFixed(quote.precision), quote.precision);

            const amount_to_sell =
                side === "buy"
                    ? {asset_id: quote.id, amount: totalChain}
                    : {asset_id: base.id, amount: amountChain};
            const min_to_receive =
                side === "buy"
                    ? {asset_id: base.id, amount: amountChain}
                    : {asset_id: quote.id, amount: totalChain};

            await createLimitOrder({
                sellerAccountId: accountData.account.id,
                amountToSell: amount_to_sell,
                minToReceive: min_to_receive,
                feeAssetId: base.id,
                expirationISO: expirationIso(30),
                fillOrKill: false,
                activeWif: session.privKeys.active
            });
            setOkMsg(`${side === "buy" ? "Buy" : "Sell"} order placed.`);
            setAmount("");
            onSubmitted?.();
        } catch (e) {
            setErr(e instanceof Error ? e.message : "submit failed");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
                <div className="text-text-primary font-semibold text-sm">
                    Place order
                </div>
                <div className="flex gap-1">
                    <button
                        type="button"
                        onClick={() => setSide("buy")}
                        className={
                            "px-3 py-1 text-xs font-semibold rounded " +
                            (side === "buy"
                                ? "bg-accent-bid text-bg-base"
                                : "text-text-muted hover:text-text-primary hover:bg-white/[0.03]")
                        }
                    >
                        Buy RQRX
                    </button>
                    <button
                        type="button"
                        onClick={() => setSide("sell")}
                        className={
                            "px-3 py-1 text-xs font-semibold rounded " +
                            (side === "sell"
                                ? "bg-accent-ask text-bg-base"
                                : "text-text-muted hover:text-text-primary hover:bg-white/[0.03]")
                        }
                    >
                        Sell RQRX
                    </button>
                </div>
            </div>

            <form onSubmit={submit} className="space-y-3">
                <Field
                    label={`Price (${base.symbol} per ${quote.symbol})`}
                    value={price}
                    onChange={setPrice}
                    placeholder="e.g. 142857"
                    sub={
                        rqrxUsdPerUnit
                            ? `${fmtUSD(rqrxUsdPerUnit)} / RQRX`
                            : null
                    }
                />
                <Field
                    label={`Amount (${base.symbol})`}
                    value={amount}
                    onChange={setAmount}
                    placeholder="0.0"
                    sub={
                        availStr && side === "sell"
                            ? `available ${parseFloat(availStr).toLocaleString()} RQRX`
                            : null
                    }
                />
                <div className="rounded bg-bg-base border border-bg-border px-3 py-2 text-xs space-y-1">
                    <Row label={`Total (${quote.symbol})`} value={totalBN.toFixed(8)} />
                    <Row
                        label="≈ USD"
                        value={totalUsd ? fmtUSD(totalUsd) : "—"}
                        accent
                    />
                    {availStr && side === "buy" && (
                        <Row
                            label={`Available ${quote.symbol}`}
                            value={parseFloat(availStr).toLocaleString(undefined, {
                                maximumFractionDigits: 8
                            })}
                            muted
                        />
                    )}
                </div>

                <button
                    type="submit"
                    disabled={!canSubmit}
                    className={
                        "w-full py-2 rounded text-sm font-semibold transition " +
                        (side === "buy"
                            ? "bg-accent-bid text-bg-base hover:bg-emerald-400"
                            : "bg-accent-ask text-bg-base hover:bg-red-400") +
                        " disabled:opacity-40 disabled:cursor-not-allowed"
                    }
                >
                    {busy
                        ? "Signing & broadcasting…"
                        : locked
                          ? "Unlock wallet to trade"
                          : side === "buy"
                            ? "Place buy limit"
                            : "Place sell limit"}
                </button>

                {err && (
                    <div className="text-accent-ask text-xs font-mono break-words">
                        {err}
                    </div>
                )}
                {okMsg && (
                    <div className="text-accent-bid text-xs font-mono">{okMsg}</div>
                )}
            </form>
        </div>
    );
}

function Field({
    label,
    value,
    onChange,
    placeholder,
    sub
}: {
    label: string;
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    sub?: string | null;
}) {
    return (
        <div>
            <div className="flex items-center justify-between">
                <label className="text-text-muted text-[10px] uppercase tracking-wider">
                    {label}
                </label>
                {sub && (
                    <span className="text-text-muted text-[10px] font-mono">
                        {sub}
                    </span>
                )}
            </div>
            <input
                inputMode="decimal"
                value={value}
                onChange={e => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder={placeholder}
                className="w-full mt-1 bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
            />
        </div>
    );
}

function Row({
    label,
    value,
    accent,
    muted
}: {
    label: string;
    value: string;
    accent?: boolean;
    muted?: boolean;
}) {
    return (
        <div className="flex items-center justify-between font-mono">
            <span className="text-text-muted">{label}</span>
            <span
                className={
                    accent
                        ? "text-accent-primary"
                        : muted
                          ? "text-text-muted"
                          : "text-text-primary"
                }
            >
                {value}
            </span>
        </div>
    );
}
