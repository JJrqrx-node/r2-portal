// Recent trades — USD-first. Each row shows USD price + USD size as the
// primary values; native amounts appear as a smaller muted secondary line.

import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fmtAmount, fmtUSDFixed} from "../lib/format";

interface Props {
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
}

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
    const price = baseAmt.div(quoteAmt); // RQRX per RQETH (native orientation)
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
    // The chain emits two fill ops per trade — one for the maker, one for
    // the taker — with identical fill_price and time. Keep only the taker
    // side so each trade appears once and the side color reflects the
    // direction that actually moved the market.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const takerOnly = (trades || []).filter((t: any) => {
        const op = t?.op || t;
        // If is_maker is missing fall back to including the row (be permissive
        // rather than show an empty list on chains that don't tag it).
        return op?.is_maker !== true;
    });
    const rows = takerOnly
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
                <div>Price (USD)</div>
                <div className="text-right">Size (USD)</div>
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
                    const usdSize =
                        ethUsd !== null ? r.quoteAmt.times(ethUsd) : null;
                    const sideColor =
                        r.side === "buy" ? "text-accent-bid" : "text-accent-ask";
                    return (
                        <div
                            key={i}
                            className="grid grid-cols-3 gap-2 px-4 py-1 text-xs font-mono hover:bg-white/[0.02]"
                        >
                            <div className={sideColor}>
                                <div>{rqrxUsd ? fmtUSDFixed(rqrxUsd, 3) : "—"}</div>
                                <div className="text-[10px] text-text-muted font-normal">
                                    {fmtAmount(r.price.toFixed(3), 3)}
                                </div>
                            </div>
                            <div className="text-right text-text-primary">
                                <div>{usdSize ? fmtUSDFixed(usdSize, 3) : "—"}</div>
                                <div className="text-[10px] text-text-muted font-normal">
                                    {fmtAmount(r.baseAmt.toFixed(0), 0)} RQRX
                                </div>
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
