import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fmtAmount, fmtUSD} from "../lib/format";

export interface OrderBookFill {
    side: "buy" | "sell";
    usdPrice: string;
    usdSize?: string;
}

interface Props {
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
    onFill?: (req: OrderBookFill) => void;
}

// Order book — USD-first. Each row shows:
//   Price        — USD per RQRX (large), native RQRX/RQETH ratio (small muted)
//   Size         — USD value of the RQRX at this level (large), RQRX (small)
//   Total        — cumulative USD depth from best to this level
export function OrderBook({snapshot, ethUsd, onFill}: Props) {
    if (!snapshot) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-6">
                <div className="text-text-muted text-sm">Loading order book…</div>
            </div>
        );
    }

    const {book, base, quote} = snapshot;
    const asks = [...book.asks].reverse();
    const bids = book.bids;

    // Cumulative-USD totals for depth visualization and the Total column.
    type Row = {
        price: BigNumber;          // native: RQRX per RQETH
        baseAmt: BigNumber;        // RQRX
        quoteAmt: BigNumber;       // RQETH
        usdPrice: BigNumber | null; // USD per RQRX
        usdSize: BigNumber | null;  // USD value of size
        cumUsd: BigNumber | null;   // running sum of usdSize from best level
    };

    function build(levels: typeof bids, fromBestAtIndex0: boolean): Row[] {
        // We want cumulative to start at "best" — for bids that's index 0,
        // for asks (reversed) that's the last element.
        const ordered = fromBestAtIndex0 ? levels : [...levels].reverse();
        let cum = new BigNumber(0);
        const built: Row[] = ordered.map(l => {
            const price = new BigNumber(l.price);
            const baseAmt = new BigNumber(l.base);
            const quoteAmt = new BigNumber(l.quote);
            const usdPrice =
                ethUsd !== null && price.gt(0)
                    ? new BigNumber(1).div(price).times(ethUsd)
                    : null;
            const usdSize =
                ethUsd !== null ? quoteAmt.times(ethUsd) : null;
            if (usdSize) cum = cum.plus(usdSize);
            return {
                price,
                baseAmt,
                quoteAmt,
                usdPrice,
                usdSize,
                cumUsd: usdSize ? cum : null
            };
        });
        // If we reversed for cumulation, reverse back.
        return fromBestAtIndex0 ? built : built.reverse();
    }

    const askRows = build(asks, false);
    const bidRows = build(bids, true);

    // Depth-bar normalization: use the largest cumulative USD across both sides.
    const allCum = [...askRows, ...bidRows]
        .map(r => (r.cumUsd ? r.cumUsd.toNumber() : 0))
        .filter(n => isFinite(n));
    const maxCum = allCum.length ? Math.max(...allCum) : 0;

    const best = bids[0] && asks[asks.length - 1]
        ? {
              bid: new BigNumber(bids[0].price),
              ask: new BigNumber(asks[asks.length - 1].price)
          }
        : null;

    const spreadStr = best
        ? best.bid.gt(0)
            ? best.ask.minus(best.bid).div(best.bid).times(100).toFixed(3) + "%"
            : "—"
        : "—";

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-bg-border flex items-center justify-between">
                <div className="text-text-primary font-semibold text-sm">
                    Order Book
                </div>
                <div className="text-text-muted text-xs font-mono">
                    {base.symbol}/{quote.symbol}
                </div>
            </div>

            <div className="grid grid-cols-3 gap-2 px-4 py-2 text-[10px] uppercase tracking-wider text-text-muted border-b border-bg-border font-mono">
                <div>Price (USD)</div>
                <div className="text-right">Size (USD)</div>
                <div className="text-right">Total (USD)</div>
            </div>

            <div>
                {askRows.map((r, i) => (
                    <Row
                        key={`a${i}`}
                        row={r}
                        side="ask"
                        maxCum={maxCum}
                        onFill={onFill}
                    />
                ))}
            </div>

            <div className="px-4 py-2 border-y border-bg-border bg-bg-elevated flex items-center justify-between text-xs font-mono">
                <span className="text-text-muted">Spread</span>
                <span className="text-text-primary">{spreadStr}</span>
            </div>

            <div>
                {bidRows.map((r, i) => (
                    <Row
                        key={`b${i}`}
                        row={r}
                        side="bid"
                        maxCum={maxCum}
                        onFill={onFill}
                    />
                ))}
            </div>
        </div>
    );
}

function Row({
    row,
    side,
    maxCum,
    onFill
}: {
    row: {
        price: BigNumber;
        baseAmt: BigNumber;
        quoteAmt: BigNumber;
        usdPrice: BigNumber | null;
        usdSize: BigNumber | null;
        cumUsd: BigNumber | null;
    };
    side: "bid" | "ask";
    maxCum: number;
    onFill?: (req: OrderBookFill) => void;
}) {
    const cumN = row.cumUsd ? row.cumUsd.toNumber() : 0;
    const widthPct = maxCum > 0 ? (cumN / maxCum) * 100 : 0;
    const barColor = side === "bid" ? "bg-accent-bid/10" : "bg-accent-ask/10";
    const priceColor =
        side === "bid" ? "text-accent-bid" : "text-accent-ask";

    // Clicking an ask = taker buy at that price.
    // Clicking a bid = taker sell at that price.
    const clickable = !!onFill && !!row.usdPrice;
    const handleClick = () => {
        if (!onFill || !row.usdPrice) return;
        onFill({
            side: side === "ask" ? "buy" : "sell",
            usdPrice: row.usdPrice.toFixed(6),
            usdSize: row.cumUsd ? row.cumUsd.toFixed(2) : undefined
        });
    };
    const handleKey = (e: React.KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClick();
        }
    };

    return (
        <div className="relative">
            <div
                className={`absolute right-0 top-0 h-full ${barColor}`}
                style={{width: `${widthPct}%`}}
            />
            <div
                role={clickable ? "button" : undefined}
                tabIndex={clickable ? 0 : undefined}
                onClick={clickable ? handleClick : undefined}
                onKeyDown={clickable ? handleKey : undefined}
                title={
                    clickable
                        ? side === "ask"
                            ? "Click to fill buy at this price (cumulative size)"
                            : "Click to fill sell at this price (cumulative size)"
                        : undefined
                }
                className={
                    "relative grid grid-cols-3 gap-2 px-4 py-1 text-xs font-mono hover:bg-white/[0.04] " +
                    (clickable ? "cursor-pointer select-none" : "")
                }
            >
                <div className={priceColor}>
                    <div>{row.usdPrice ? fmtUSD(row.usdPrice) : "—"}</div>
                    <div className="text-[10px] text-text-muted font-normal">
                        {fmtAmount(row.price.toFixed(4), 4)}
                    </div>
                </div>
                <div className="text-right text-text-primary">
                    <div>{row.usdSize ? fmtUSD(row.usdSize) : "—"}</div>
                    <div className="text-[10px] text-text-muted font-normal">
                        {fmtAmount(row.baseAmt.toFixed(2), 2)} RQRX
                    </div>
                </div>
                <div className="text-right text-text-secondary">
                    <div>{row.cumUsd ? fmtUSD(row.cumUsd) : "—"}</div>
                </div>
            </div>
        </div>
    );
}
