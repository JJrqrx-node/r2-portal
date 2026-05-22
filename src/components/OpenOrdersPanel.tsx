// Open limit orders for the unlocked account on the current market.
// Allows canceling. Cancel signs with the active key held in the in-memory
// wallet session — keys never leave this tab.

import {useState} from "react";
import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import type {FullAccount, LimitOrder} from "../lib/chain";
import {cancelLimitOrder} from "../lib/tx";
import {getSession} from "../lib/wallet";
import {fmtAmount, fmtUSD} from "../lib/format";

interface Props {
    accountData: FullAccount | null;
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
    locked: boolean;
    onChanged?: () => void;
}

interface NormalizedOrder {
    id: string;
    side: "buy" | "sell";
    price: BigNumber;         // RQRX per RQETH
    amount: BigNumber;         // RQRX
    total: BigNumber;          // RQETH
    forSale: BigNumber;        // remaining size in source units
    forSaleSymbol: string;
}

function normalize(
    o: LimitOrder,
    baseId: string,
    quoteId: string,
    basePrec: number,
    quotePrec: number
): NormalizedOrder | null {
    const sellBase = o.sell_price.base;
    const sellQuote = o.sell_price.quote;
    const baseAmt = new BigNumber(sellBase.amount);
    const quoteAmt = new BigNumber(sellQuote.amount);
    if (baseAmt.isZero() || quoteAmt.isZero()) return null;

    // Order can be either direction.
    if (sellBase.asset_id === quoteId && sellQuote.asset_id === baseId) {
        // Selling RQETH for RQRX -> this is a buy of RQRX.
        const quoteH = baseAmt.div(new BigNumber(10).pow(quotePrec)); // RQETH offered
        const baseH = quoteAmt.div(new BigNumber(10).pow(basePrec));  // RQRX wanted
        const price = baseH.div(quoteH);
        const forSale = new BigNumber(o.for_sale).div(new BigNumber(10).pow(quotePrec));
        // Effective amount (RQRX) you'd buy with remaining for_sale RQETH at this price.
        const amount = forSale.times(price);
        return {
            id: o.id,
            side: "buy",
            price,
            amount,
            total: forSale,
            forSale,
            forSaleSymbol: "RQETH"
        };
    }
    if (sellBase.asset_id === baseId && sellQuote.asset_id === quoteId) {
        // Selling RQRX for RQETH -> this is a sell of RQRX.
        const baseH = baseAmt.div(new BigNumber(10).pow(basePrec)); // RQRX offered
        const quoteH = quoteAmt.div(new BigNumber(10).pow(quotePrec)); // RQETH wanted
        const price = baseH.div(quoteH);
        const forSale = new BigNumber(o.for_sale).div(new BigNumber(10).pow(basePrec));
        const total = forSale.div(price);
        return {
            id: o.id,
            side: "sell",
            price,
            amount: forSale,
            total,
            forSale,
            forSaleSymbol: "RQRX"
        };
    }
    return null;
}

export function OpenOrdersPanel({
    accountData,
    snapshot,
    ethUsd,
    locked,
    onChanged
}: Props) {
    const [cancellingId, setCancellingId] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);

    if (locked || !accountData) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-primary font-semibold text-sm mb-1">
                    Open orders
                </div>
                <div className="text-text-muted text-xs">
                    {locked
                        ? "Unlock a wallet to view orders."
                        : "Loading…"}
                </div>
            </div>
        );
    }

    const orders = (accountData.limit_orders || [])
        .map(o => {
            if (!snapshot) return null;
            return normalize(
                o,
                snapshot.base.id,
                snapshot.quote.id,
                snapshot.base.precision,
                snapshot.quote.precision
            );
        })
        .filter((x): x is NormalizedOrder => x !== null);

    const cancel = async (id: string) => {
        setErr(null);
        const session = getSession();
        if (!session) {
            setErr("Wallet locked");
            return;
        }
        if (!accountData.account.id) {
            setErr("No account id");
            return;
        }
        setCancellingId(id);
        try {
            await cancelLimitOrder({
                feePayingAccountId: accountData.account.id,
                orderId: id,
                feeAssetId: snapshot?.base.id || "1.3.0",
                activeWif: session.privKeys.active
            });
            onChanged?.();
        } catch (e) {
            setErr(e instanceof Error ? e.message : "cancel failed");
        } finally {
            setCancellingId(null);
        }
    };

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-bg-border flex items-center justify-between">
                <div className="text-text-primary font-semibold text-sm">
                    Open orders
                </div>
                <div className="text-text-muted text-xs font-mono">
                    {orders.length}
                </div>
            </div>

            {err && (
                <div className="px-4 py-2 bg-accent-ask/10 text-accent-ask text-xs font-mono">
                    {err}
                </div>
            )}

            {orders.length === 0 ? (
                <div className="px-4 py-6 text-text-muted text-xs text-center">
                    No open orders on this market.
                </div>
            ) : (
                <div className="overflow-auto max-h-[280px]">
                    <div className="grid grid-cols-[60px_1fr_1fr_1fr_56px] gap-2 px-4 py-2 text-[10px] uppercase tracking-wider text-text-muted border-b border-bg-border font-mono">
                        <div>Side</div>
                        <div className="text-right">Price</div>
                        <div className="text-right">Amount (RQRX)</div>
                        <div className="text-right">Total (RQETH)</div>
                        <div />
                    </div>
                    {orders.map(o => {
                        const usdPrice =
                            ethUsd !== null && o.price.gt(0)
                                ? new BigNumber(1)
                                      .div(o.price)
                                      .times(ethUsd)
                                : null;
                        const sideColor =
                            o.side === "buy"
                                ? "text-accent-bid"
                                : "text-accent-ask";
                        return (
                            <div
                                key={o.id}
                                className="grid grid-cols-[60px_1fr_1fr_1fr_56px] gap-2 px-4 py-1 text-xs font-mono items-center hover:bg-white/[0.02]"
                            >
                                <div className={`uppercase font-semibold ${sideColor}`}>
                                    {o.side}
                                </div>
                                <div className="text-right text-text-primary">
                                    <div>{fmtAmount(o.price.toFixed(4), 4)}</div>
                                    {usdPrice && (
                                        <div className="text-[10px] text-text-muted font-normal">
                                            {fmtUSD(usdPrice)}
                                        </div>
                                    )}
                                </div>
                                <div className="text-right text-text-secondary">
                                    {fmtAmount(o.amount.toFixed(2), 2)}
                                </div>
                                <div className="text-right text-text-secondary">
                                    {fmtAmount(o.total.toFixed(8), 8)}
                                </div>
                                <div className="text-right">
                                    <button
                                        onClick={() => cancel(o.id)}
                                        disabled={cancellingId === o.id}
                                        className="text-[10px] text-text-muted hover:text-accent-ask disabled:opacity-50"
                                    >
                                        {cancellingId === o.id ? "…" : "cancel"}
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
