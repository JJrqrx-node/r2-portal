// Recent fill orders panel. Each row shows the trade price (RQRX/RQETH),
// inferred side, size, and a USD subtitle.

import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fmtAmount, fmtUSD} from "../lib/format";

interface Props {
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
}

// Trade payloads from get_fill_order_history are shaped like:
//   {id, key, time, op: {fill_order, pays:{amount, asset_id}, receives:{amount, asset_id}, ...}}
// Side is inferred by which asset was paid.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeTrade(t: any, baseId: string, quoteId: string, basePrec: number, quotePrec: number) {
    const op = t.op || t;
    const pays = op.pays;
    const receives = op.receives;
    const time = t.time || op.time || "";
    if (!pays || !receives) return null;

    let baseAmt: BigNumber;
    let quoteAmt: BigNumber;
    let side: "buy" | "sell";
    if (pays.asset_id === baseId) {
        // Seller paid base (RQRX) -> received quote (RQETH). This is a sell of RQRX.
        baseAmt = new BigNumber(pays.amount).div(new BigNumber(10).pow(basePrec));
        quoteAmt = new BigNumber(receives.amount).div(new BigNumber(10).pow(quotePrec));
        side = "sell";
    } else if (pays.asset_id === quoteId) {
        baseAmt = new BigNumber(receives.amount).div(new BigNumber(10).pow(basePrec));
        quoteAmt = new BigNumber(pays.amount).div(new BigNumber(10).pow(quotePrec));
        side = "buy";
    } else {
        return null;
    }
    if (baseAmt.isZero()) return null;
    // Price = RQRX per RQETH (base/quote), matches the rest of the UI.
    const price = baseAmt.div(quoteAmt);
    return {time, side, baseAmt, quoteAmt, price};
}

function formatTime(iso: string): string {
    if (!iso) return "—";
    const d = new Date(iso.endsWith("Z") ? iso : iso + "Z");
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleTimeString([], {hour12: false});
}

export function TradesPanel({snapshot, ethUsd}: Props) {
    if (!snapshot) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-6">
                <div className="text-text-muted text-sm">Loading trades…</div>
            </div>
        );
    }

    const {base, quote, trades} = snapshot;
    const rows = (trades || [])
        .map(t => normalizeTrade(t, base.id, quote.id, base.precision, quote.precision))
        .filter((x): x is NonNullable<ReturnType<typeof normalizeTrade>> => x !== null)
        .slice(0, 40);

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-bg-border flex items-center justify-between">
                <div className="text-text-primary font-semibold text-sm">
                    Recent trades
                </div>
                <div className="text-text-muted text-xs font-mono">
                    {base.symbol}/{quote.symbol}
                </div>
            </div>

            <div className="grid grid-cols-3 gap-2 px-4 py-2 text-[10px] uppercase tracking-wider text-text-muted border-b border-bg-border font-mono">
                <div>Price ({quote.symbol})</div>
                <div className="text-right">Size ({base.symbol})</div>
                <div className="text-right">Time</div>
            </div>

            <div className="overflow-auto max-h-[480px]">
                {rows.length === 0 && (
                    <div className="px-4 py-6 text-text-muted text-xs text-center">
                        No recent trades
                    </div>
                )}
                {rows.map((r, i) => {
                    const rqrxUsd =
                        ethUsd !== null && r.price.gt(0)
                            ? new BigNumber(1).div(r.price).times(ethUsd)
                            : null;
                    const sideColor =
                        r.side === "buy" ? "text-accent-bid" : "text-accent-ask";
                    return (
                        <div
                            key={i}
                            className="grid grid-cols-3 gap-2 px-4 py-1 text-xs font-mono hover:bg-white/[0.02]"
                        >
                            <div className={sideColor}>
                                <div>{fmtAmount(r.price.toFixed(4), 4)}</div>
                                {rqrxUsd && (
                                    <div className="text-[10px] text-text-muted font-normal">
                                        {fmtUSD(rqrxUsd)} / RQRX
                                    </div>
                                )}
                            </div>
                            <div className="text-right text-text-primary">
                                {fmtAmount(r.baseAmt.toFixed(2), 2)}
                            </div>
                            <div className="text-right text-text-muted">
                                {formatTime(r.time)}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
