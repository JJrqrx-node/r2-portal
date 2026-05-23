// Buy / sell limit form — USD-first inputs. The user enters:
//   Price  — USD per RQRX
//   Amount — USD total they want to spend / receive
// We derive the native price (RQRX per RQETH) and native amount (RQRX),
// build a limit_order_create operation, sign with the unlocked active key,
// and broadcast. The native breakdown is shown beneath each input so power
// users can still verify what the chain will actually see.
//
// Requires ETH/USD to be known — if it's offline we fall back to native
// entry mode automatically.

import {useState, useEffect, useMemo} from "react";
import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import type {FullAccount} from "../lib/chain";
import {createLimitOrder, toChainUnits, fromChainUnits} from "../lib/tx";
import {getSession, getActiveWif} from "../lib/wallet";
import {ExtensionSigningNotice} from "./ExtensionSigningNotice";
import {fmtUSD, fmtAmount} from "../lib/format";
import {computeFillForSize, isBookCrossed} from "../lib/fill";
import {formatChainError} from "../lib/chainError";

export interface TradeFormPrefill {
    side: "buy" | "sell";
    usdPrice: string;
    usdSize?: string;
    nonce: number;
}

interface Props {
    snapshot: MarketSnapshot | null;
    accountData: FullAccount | null;
    ethUsd: number | null;
    locked: boolean;
    onSubmitted?: () => void;
    prefill?: TradeFormPrefill | null;
}

type Side = "buy" | "sell";

function expirationIso(daysFromNow = 30): string {
    const d = new Date(Date.now() + daysFromNow * 86400_000);
    return d.toISOString().split(".")[0];
}

type Mode = "limit" | "bestfill";

export function TradeForm({
    snapshot,
    accountData,
    ethUsd,
    locked,
    onSubmitted,
    prefill
}: Props) {
    const [side, setSide] = useState<Side>("buy");
    const [mode, setMode] = useState<Mode>("limit");
    const [usdPrice, setUsdPrice] = useState("");        // USD per RQRX (limit mode)
    const [usdAmount, setUsdAmount] = useState("");      // USD total
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [okMsg, setOkMsg] = useState<string | null>(null);

    // Default price = current market USD price for RQRX.
    const defaultUsdPrice = useMemo(() => {
        if (!snapshot || ethUsd === null) return null;
        const latest = new BigNumber(snapshot.ticker.latest);
        if (latest.lte(0)) return null;
        return new BigNumber(1).div(latest).times(ethUsd);
    }, [snapshot, ethUsd]);

    // Top-of-book USD prices for the "Best offer" shortcut.
    //
    // IMPORTANT: R-Squared's get_order_book has inverted semantics for this
    // pair compared to conventional exchanges. Verified against real fills:
    //   - book.bids[] = SELLERS of RQRX (people offering RQRX, wanting RQETH),
    //     sorted CHEAPEST first in USD.
    //   - book.asks[] = BUYERS of RQRX (people offering RQETH, wanting RQRX),
    //     sorted HIGHEST USD first.
    //
    // So:
    //   buy  RQRX -> hit cheapest seller -> book.bids[0]
    //   sell RQRX -> hit highest buyer    -> book.asks[0]
    //
    // Native book price is RQRX/RQETH; convert to USD/RQRX: 1/native * ethUsd.
    const bestUsdPrice = useMemo(() => {
        if (!snapshot || ethUsd === null) return null;
        const {asks, bids} = snapshot.book;
        const level = side === "buy" ? bids[0] : asks[0];
        if (!level) return null;
        const native = new BigNumber(level.price);
        if (native.lte(0)) return null;
        return new BigNumber(1).div(native).times(ethUsd);
    }, [snapshot, ethUsd, side]);

    // ---- BEST FILL plan ----
    // Walks the book to convert a USD amount into a fill plan with VWAP.
    // The order is later sent as a limit at the WORST consumed level so the
    // matching engine sweeps everything better. Returns null in limit mode
    // or when the snapshot/inputs aren't ready.
    const fillPlan = useMemo(() => {
        if (mode !== "bestfill") return null;
        if (!snapshot || ethUsd === null) return null;
        const amt = new BigNumber(usdAmount || 0);
        if (amt.lte(0)) return null;
        // See comment on bestUsdPrice above. BUY walks the seller side
        // (book.bids), SELL walks the buyer side (book.asks).
        const levels =
            side === "buy" ? snapshot.book.bids : snapshot.book.asks;
        if (!levels.length) return null;

        // Initial RQRX size estimate from top-of-book USD price.
        const topNative = new BigNumber(levels[0].price);
        if (topNative.lte(0)) return null;
        const topUsdPrice = new BigNumber(1).div(topNative).times(ethUsd);
        if (topUsdPrice.lte(0)) return null;
        let baseEst = amt.div(topUsdPrice);

        // Two-pass refinement: walk once, then re-estimate base from VWAP.
        let plan = computeFillForSize(levels, baseEst, ethUsd);
        if (plan.vwapUsd && plan.vwapUsd.gt(0) && baseEst.gt(0)) {
            const refinedBase = amt.div(plan.vwapUsd);
            if (refinedBase.minus(baseEst).abs().div(baseEst).gt(0.01)) {
                baseEst = refinedBase;
                plan = computeFillForSize(levels, baseEst, ethUsd);
            }
        }
        return plan;
    }, [mode, side, snapshot, ethUsd, usdAmount]);

    useEffect(() => {
        if (defaultUsdPrice && !usdPrice) {
            setUsdPrice(defaultUsdPrice.toFixed(6));
        }
    }, [defaultUsdPrice, usdPrice]);

    // Order-book click prefill. Re-applies on every nonce change so the same
    // row can be clicked twice. Clears any prior error/success messages so the
    // user sees a fresh form. Switches to limit mode since the click is
    // setting a specific price.
    useEffect(() => {
        if (!prefill) return;
        setSide(prefill.side);
        setMode("limit");
        setUsdPrice(prefill.usdPrice);
        if (prefill.usdSize) setUsdAmount(prefill.usdSize);
        setErr(null);
        setOkMsg(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prefill?.nonce]);

    if (!snapshot) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-muted text-sm">Loading market…</div>
            </div>
        );
    }
    if (ethUsd === null) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-primary font-semibold text-sm mb-1">
                    Place order
                </div>
                <div className="text-text-muted text-xs">
                    USD pricing source is offline. Trading is paused until
                    ETH/USD recovers.
                </div>
            </div>
        );
    }

    const {base, quote} = snapshot;

    const usdAmountBN = new BigNumber(usdAmount || 0);
    const crossed = isBookCrossed(snapshot.book.asks, snapshot.book.bids);

    // Resolve the effective USD price for the order:
    //   - limit mode: whatever the user typed
    //   - bestfill mode: VWAP from the plan
    const usdPriceBN =
        mode === "bestfill"
            ? fillPlan?.vwapUsd ?? new BigNumber(0)
            : new BigNumber(usdPrice || 0);
    // Worst level consumed — used as the limit price sent to the chain in
    // bestfill mode so we sweep everything strictly better than it.
    const worstFillUsdPrice =
        mode === "bestfill" && fillPlan && fillPlan.levels.length
            ? fillPlan.levels[fillPlan.levels.length - 1].usdPrice
            : null;

    // Derive native values from USD inputs.
    //   nativePrice (RQRX/RQETH) = ethUsd / usdPrice
    //   nativeRqrx               = usdAmount / usdPrice
    //   nativeRqeth              = usdAmount / ethUsd
    const nativePrice = usdPriceBN.gt(0)
        ? new BigNumber(ethUsd).div(usdPriceBN)
        : new BigNumber(0);
    const nativeRqrx = usdPriceBN.gt(0)
        ? usdAmountBN.div(usdPriceBN)
        : new BigNumber(0);
    const nativeRqeth = new BigNumber(ethUsd).gt(0)
        ? usdAmountBN.div(ethUsd)
        : new BigNumber(0);

    // Account balances for the relevant asset on this side.
    let availUsd: BigNumber | null = null;
    let availNative: BigNumber | null = null;
    let availSymbol = "";
    if (accountData) {
        if (side === "buy") {
            // Spending RQETH.
            const bal = accountData.balances.find(b => b.asset_id === quote.id);
            if (bal) {
                availNative = new BigNumber(fromChainUnits(bal.amount, quote.precision));
                availUsd = availNative.times(ethUsd);
                availSymbol = quote.symbol;
            }
        } else {
            // Selling RQRX.
            const bal = accountData.balances.find(b => b.asset_id === base.id);
            if (bal) {
                availNative = new BigNumber(fromChainUnits(bal.amount, base.precision));
                availUsd = usdPriceBN.gt(0) ? availNative.times(usdPriceBN) : null;
                availSymbol = base.symbol;
            }
        }
    }

    // Bestfill must have a real plan with something fillable.
    const bestfillReady =
        mode === "bestfill" &&
        !!fillPlan &&
        fillPlan.baseFilled.gt(0) &&
        !!worstFillUsdPrice &&
        worstFillUsdPrice.gt(0);

    const canSubmit =
        !locked &&
        !!accountData &&
        !busy &&
        usdAmountBN.gt(0) &&
        (mode === "limit"
            ? usdPriceBN.gt(0) && nativeRqrx.gt(0) && nativeRqeth.gt(0)
            : bestfillReady);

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
        const activeWif = getActiveWif(session);
        if (!activeWif) {
            // Extension-sourced session — trading via extension is Phase 2.
            setErr(
                "Trading via the R2 Wallet extension is coming. Sign in with your brain key to trade."
            );
            return;
        }
        setBusy(true);
        try {
            // In bestfill mode the on-chain order uses the WORST consumed
            // price as the limit (so the engine sweeps everything better)
            // and the actual filled base/quote sizes from the plan — NOT
            // the user's USD amount, because if the book ran out we only
            // place an order for what's truly fillable.
            const orderNativeRqrx =
                mode === "bestfill" && fillPlan
                    ? fillPlan.baseFilled
                    : nativeRqrx;
            const orderNativeRqeth =
                mode === "bestfill" && fillPlan
                    ? fillPlan.quoteFilled
                    : nativeRqeth;

            // BESTFILL SLIPPAGE GUARD
            // When we compute fillPlan.quoteFilled from a level’s
            // (base, quote) snapshot, floating-point rounding plus
            // toFixed(precision) can push the resulting ratio a hair
            // WORSE than the buyer/seller on the level we’re trying to hit.
            // The matching engine then refuses to cross by that hair and
            // the order sits in open orders — exactly the failure mode the
            // user just reported (sell at native 499999.88 vs buyer at
            // native 500000.0 — 0.0000235% off).
            //
            // Fix: in bestfill mode, tighten min_to_receive by 0.5% so the
            // chain accepts any price strictly better than (worst_swept -
            // 0.5%). This is a one-way tolerance — we are willing to
            // accept up to 0.5% worse fill than the planned VWAP. The full
            // book always fills first at the better prices, so in practice
            // realized slippage is dust.
            const BESTFILL_SLIPPAGE_BPS = 50; // 0.50%
            let orderNativeRqrxFinal = orderNativeRqrx;
            let orderNativeRqethFinal = orderNativeRqeth;
            if (mode === "bestfill" && fillPlan) {
                const slipFactor = new BigNumber(10000 - BESTFILL_SLIPPAGE_BPS).div(10000);
                if (side === "buy") {
                    // We pay RQETH; min_to_receive is RQRX. Reduce expected
                    // RQRX out by tolerance to allow a slightly higher
                    // effective price than VWAP.
                    orderNativeRqrxFinal = orderNativeRqrx.times(slipFactor);
                } else {
                    // We pay RQRX; min_to_receive is RQETH. Reduce expected
                    // RQETH in by tolerance to allow a slightly lower
                    // effective sale price than VWAP.
                    orderNativeRqethFinal = orderNativeRqeth.times(slipFactor);
                }
            }

            const amountChain = toChainUnits(
                orderNativeRqrx.toFixed(base.precision),
                base.precision
            );
            const totalChain = toChainUnits(
                orderNativeRqeth.toFixed(quote.precision),
                quote.precision
            );
            // Slippage-adjusted chain units for min_to_receive.
            const amountChainMin = toChainUnits(
                orderNativeRqrxFinal.toFixed(base.precision),
                base.precision
            );
            const totalChainMin = toChainUnits(
                orderNativeRqethFinal.toFixed(quote.precision),
                quote.precision
            );

            // amount_to_sell uses the ORIGINAL plan size (what we offer).
            // min_to_receive uses the SLIPPAGE-ADJUSTED size (what we
            // require). In limit mode both sides match (no slippage adj).
            const amount_to_sell =
                side === "buy"
                    ? {asset_id: quote.id, amount: totalChain}
                    : {asset_id: base.id, amount: amountChain};
            const min_to_receive =
                side === "buy"
                    ? {asset_id: base.id, amount: amountChainMin}
                    : {asset_id: quote.id, amount: totalChainMin};

            await createLimitOrder({
                sellerAccountId: accountData.account.id,
                amountToSell: amount_to_sell,
                minToReceive: min_to_receive,
                feeAssetId: base.id,
                expirationISO: expirationIso(30),
                fillOrKill: false,
                activeWif
            });
            setOkMsg(`${side === "buy" ? "Buy" : "Sell"} order placed.`);
            setUsdAmount("");
            onSubmitted?.();
        } catch (e) {
            setErr(formatChainError(e));
        } finally {
            setBusy(false);
        }
    };

    const Pct = ({pct}: {pct: number}) => (
        <button
            type="button"
            onClick={() => {
                if (!availUsd) return;
                const v = availUsd.times(pct).toFixed(2);
                setUsdAmount(v);
            }}
            className="px-2 py-0.5 text-[10px] font-mono rounded text-text-muted hover:text-text-primary hover:bg-white/[0.04]"
        >
            {Math.round(pct * 100)}%
        </button>
    );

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
                {/* Mode toggle: Limit vs Best fill */}
                <div className="flex items-center gap-1 bg-bg-base border border-bg-border rounded p-0.5">
                    <button
                        type="button"
                        onClick={() => setMode("limit")}
                        className={
                            "flex-1 py-1 text-[11px] font-semibold rounded transition " +
                            (mode === "limit"
                                ? "bg-accent-primary/20 text-accent-primary"
                                : "text-text-muted hover:text-text-primary")
                        }
                    >
                        Limit
                    </button>
                    <button
                        type="button"
                        onClick={() => setMode("bestfill")}
                        className={
                            "flex-1 py-1 text-[11px] font-semibold rounded transition " +
                            (mode === "bestfill"
                                ? "bg-accent-primary/20 text-accent-primary"
                                : "text-text-muted hover:text-text-primary")
                        }
                        title="Walk the book and fill at the best available prices for your size"
                    >
                        Best fill for size
                    </button>
                </div>

                {crossed && (
                    <div className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 leading-snug">
                        Order book is crossed — the best bid is at or above the best ask. Trade carefully; the matching engine will execute against whichever side you take immediately.
                    </div>
                )}

                {mode === "limit" ? (
                    <Field
                        label="Price (USD per RQRX)"
                        value={usdPrice}
                        onChange={setUsdPrice}
                        placeholder={defaultUsdPrice ? defaultUsdPrice.toFixed(6) : "0.0148"}
                        prefix="$"
                        sub={
                            nativePrice.gt(0)
                                ? `${fmtAmount(nativePrice.toFixed(4), 4)} ${base.symbol}/${quote.symbol}`
                                : null
                        }
                        action={
                            bestUsdPrice ? (
                                <button
                                    type="button"
                                    onClick={() =>
                                        setUsdPrice(bestUsdPrice.toFixed(8))
                                    }
                                    title={
                                        side === "buy"
                                            ? `Best ask: $${bestUsdPrice.toFixed(8)} (cheapest seller)`
                                            : `Best bid: $${bestUsdPrice.toFixed(8)} (highest buyer)`
                                    }
                                    className="absolute right-1 top-1/2 -translate-y-1/2 px-2.5 py-1 text-[11px] font-semibold rounded bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25 border border-accent-primary/50 transition"
                                >
                                    Best offer
                                </button>
                            ) : null
                        }
                        actionInside
                    />
                ) : (
                    <ReadonlyField
                        label="VWAP (USD per RQRX)"
                        value={
                            fillPlan && fillPlan.vwapUsd && fillPlan.vwapUsd.gt(0)
                                ? `$${fillPlan.vwapUsd.toFixed(8)}`
                                : "—"
                        }
                        sub={
                            fillPlan && fillPlan.levels.length
                                ? `${fillPlan.levels.length} level${fillPlan.levels.length === 1 ? "" : "s"} consumed · worst $${worstFillUsdPrice ? worstFillUsdPrice.toFixed(8) : "—"}`
                                : usdAmountBN.gt(0)
                                  ? "No fills available on this side"
                                  : "Enter an amount to preview the fill"
                        }
                    />
                )}
                <Field
                    label={side === "buy" ? "Amount to spend (USD)" : "Amount to sell (USD)"}
                    value={usdAmount}
                    onChange={setUsdAmount}
                    placeholder="100.00"
                    prefix="$"
                    sub={
                        mode === "bestfill" && fillPlan && fillPlan.baseFilled.gt(0)
                            ? `${fmtAmount(fillPlan.baseFilled.toFixed(2), 2)} ${base.symbol} fillable`
                            : nativeRqrx.gt(0)
                              ? `${fmtAmount(nativeRqrx.toFixed(2), 2)} ${base.symbol}`
                              : null
                    }
                />

                {mode === "bestfill" && fillPlan && fillPlan.unfilledBase.gt(0) && (
                    <div className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 leading-snug">
                        Book ran out of liquidity. Only {fmtAmount(fillPlan.baseFilled.toFixed(2), 2)} {base.symbol} of your requested size will fill. Your order will be placed for the fillable portion only.
                    </div>
                )}

                {mode === "bestfill" && fillPlan && fillPlan.baseFilled.gt(0) && (
                    <div className="text-[10px] text-text-muted leading-snug px-1">
                        Best fill accepts up to 0.5% slippage from the planned VWAP so floating-point rounding doesn't lock the order out of an obvious match. In practice realized slippage is dust because better-priced levels fill first.
                    </div>
                )}

                {mode === "bestfill" && fillPlan && fillPlan.levels.length > 0 && (
                    <div className="rounded bg-bg-base border border-bg-border">
                        <div className="px-3 py-1.5 border-b border-bg-border text-[10px] uppercase tracking-wider text-text-muted">
                            Fill breakdown
                        </div>
                        <div className="grid grid-cols-3 gap-2 px-3 py-1 text-[10px] uppercase tracking-wider text-text-muted/70 border-b border-bg-border/60">
                            <span>Price (USD)</span>
                            <span className="text-right">{base.symbol}</span>
                            <span className="text-right">USD value</span>
                        </div>
                        <div className="max-h-32 overflow-y-auto">
                            {fillPlan.levels.map((lvl, i) => (
                                <div
                                    key={i}
                                    className="grid grid-cols-3 gap-2 px-3 py-1 text-[11px] font-mono text-text-primary border-b border-bg-border/40 last:border-b-0"
                                >
                                    <span>${lvl.usdPrice.toFixed(8)}</span>
                                    <span className="text-right">{fmtAmount(lvl.baseFilled.toFixed(2), 2)}</span>
                                    <span className="text-right">{fmtUSD(lvl.usdValue)}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {availUsd && (
                    <div className="flex items-center justify-between -mt-1">
                        <div className="text-text-muted text-[10px] font-mono">
                            available {fmtUSD(availUsd)}
                            {availNative && (
                                <span className="text-text-muted/70 ml-2">
                                    ({fmtAmount(availNative.toFixed(8), 8)} {availSymbol})
                                </span>
                            )}
                        </div>
                        <div className="flex gap-1">
                            <Pct pct={0.25} />
                            <Pct pct={0.5} />
                            <Pct pct={1} />
                        </div>
                    </div>
                )}

                {(() => {
                    // Summary uses plan fills in bestfill mode, USD-derived values in limit mode.
                    const summaryBase =
                        mode === "bestfill" && fillPlan
                            ? fillPlan.baseFilled
                            : nativeRqrx;
                    const summaryQuote =
                        mode === "bestfill" && fillPlan
                            ? fillPlan.quoteFilled
                            : nativeRqeth;
                    const summaryUsd =
                        mode === "bestfill" && fillPlan
                            ? fillPlan.usdTotal
                            : usdAmountBN;
                    return (
                        <div className="rounded bg-bg-base border border-bg-border px-3 py-2 text-xs space-y-1">
                            <Row label="You'll spend" value={
                                side === "buy"
                                    ? `${fmtAmount(summaryQuote.toFixed(8), 8)} ${quote.symbol}`
                                    : `${fmtAmount(summaryBase.toFixed(2), 2)} ${base.symbol}`
                            } />
                            <Row label="You'll receive" value={
                                side === "buy"
                                    ? `${fmtAmount(summaryBase.toFixed(2), 2)} ${base.symbol}`
                                    : `${fmtAmount(summaryQuote.toFixed(8), 8)} ${quote.symbol}`
                            } />
                            <Row label="Total" value={fmtUSD(summaryUsd)} accent />
                        </div>
                    );
                })()}

                {(() => {
                    const s = getSession();
                    const extensionSession = s?.source === "extension";
                    return (
                        <>
                            {extensionSession && (
                                <ExtensionSigningNotice feature="Trading" />
                            )}
                            <button
                                type="submit"
                                disabled={!canSubmit || extensionSession}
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
                                    : extensionSession
                                      ? "Sign in with brain key to trade"
                                      : locked
                                        ? "Unlock wallet to trade"
                                        : side === "buy"
                                          ? "Place buy limit"
                                          : "Place sell limit"}
                            </button>
                        </>
                    );
                })()}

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
    prefix,
    sub,
    action,
    actionInside
}: {
    label: string;
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    prefix?: string;
    sub?: string | null;
    action?: React.ReactNode;
    actionInside?: boolean;
}) {
    return (
        <div>
            <div className="flex items-center justify-between gap-2">
                <label className="text-text-muted text-[10px] uppercase tracking-wider">
                    {label}
                </label>
                <div className="flex items-center gap-2">
                    {sub && (
                        <span className="text-text-muted text-[10px] font-mono">
                            ≈ {sub}
                        </span>
                    )}
                    {!actionInside && action}
                </div>
            </div>
            <div className="relative mt-1">
                {prefix && (
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted font-mono text-sm">
                        {prefix}
                    </span>
                )}
                <input
                    inputMode="decimal"
                    value={value}
                    onChange={e =>
                        onChange(e.target.value.replace(/[^0-9.]/g, ""))
                    }
                    placeholder={placeholder}
                    className={
                        "w-full bg-bg-base border border-bg-border rounded py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary " +
                        (prefix ? "pl-6 " : "") +
                        (actionInside ? "pr-24 " : prefix ? "pr-2" : "px-2")
                    }
                />
                {actionInside && action}
            </div>
        </div>
    );
}

function ReadonlyField({
    label,
    value,
    sub
}: {
    label: string;
    value: string;
    sub?: string | null;
}) {
    return (
        <div>
            <div className="flex items-center justify-between gap-2">
                <label className="text-text-muted text-[10px] uppercase tracking-wider">
                    {label}
                </label>
                {sub && (
                    <span className="text-text-muted text-[10px] font-mono">
                        {sub}
                    </span>
                )}
            </div>
            <div className="mt-1 w-full bg-bg-base border border-bg-border rounded py-1.5 px-2 text-sm font-mono text-text-primary">
                {value}
            </div>
        </div>
    );
}

function Row({
    label,
    value,
    accent
}: {
    label: string;
    value: string;
    accent?: boolean;
}) {
    return (
        <div className="flex items-center justify-between font-mono">
            <span className="text-text-muted">{label}</span>
            <span
                className={accent ? "text-accent-primary" : "text-text-primary"}
            >
                {value}
            </span>
        </div>
    );
}
