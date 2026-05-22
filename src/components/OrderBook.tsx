import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fmtAmount, fmtUSD} from "../lib/format";

interface Props {
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
}

// Order book — bids on bottom, asks on top, spread in the middle.
// USD is shown as a subtle secondary line under each price so it
// never competes with the on-chain numbers but is always visible.
export function OrderBook({snapshot, ethUsd}: Props) {
    if (!snapshot) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-6">
                <div className="text-text-muted text-sm">Loading order book…</div>
            </div>
        );
    }

    const {book, base, quote} = snapshot;

    // book.bids / book.asks are sorted from best to worst. Each entry has
    // `price` = quote/base (RQRX per RQETH in this market), and `base` /
    // `quote` are the order sizes.
    // For display we want asks descending (worst at top) and bids descending
    // (best at top) so the spread sits in the middle.
    const asks = [...book.asks].reverse();
    const bids = book.bids;

    // For the depth bar background, normalize cumulative base size.
    const allLevels = [...asks, ...bids];
    const maxBase = allLevels.reduce(
        (m, l) => Math.max(m, parseFloat(l.base)),
        0
    );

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
                <div>Price ({quote.symbol})</div>
                <div className="text-right">Size ({base.symbol})</div>
                <div className="text-right">Total ({quote.symbol})</div>
            </div>

            <div>
                {asks.map((l, i) => (
                    <Row
                        key={`a${i}`}
                        level={l}
                        side="ask"
                        maxBase={maxBase}
                        ethUsd={ethUsd}
                    />
                ))}
            </div>

            <div className="px-4 py-2 border-y border-bg-border bg-bg-elevated flex items-center justify-between text-xs font-mono">
                <span className="text-text-muted">Spread</span>
                <span className="text-text-primary">{spreadStr}</span>
            </div>

            <div>
                {bids.map((l, i) => (
                    <Row
                        key={`b${i}`}
                        level={l}
                        side="bid"
                        maxBase={maxBase}
                        ethUsd={ethUsd}
                    />
                ))}
            </div>
        </div>
    );
}

function Row({
    level,
    side,
    maxBase,
    ethUsd
}: {
    level: {price: string; base: string; quote: string};
    side: "bid" | "ask";
    maxBase: number;
    ethUsd: number | null;
}) {
    // Each level's price = RQRX per RQETH. The inverse (RQETH per RQRX) times
    // ethUsd gives the USD price of 1 RQRX at that order's level.
    const price = new BigNumber(level.price);
    const rqrxUsd =
        ethUsd !== null && price.gt(0)
            ? new BigNumber(1).div(price).times(ethUsd)
            : null;

    const baseNum = parseFloat(level.base);
    const widthPct = maxBase > 0 ? (baseNum / maxBase) * 100 : 0;
    const barColor = side === "bid" ? "bg-accent-bid/10" : "bg-accent-ask/10";
    const priceColor =
        side === "bid" ? "text-accent-bid" : "text-accent-ask";

    return (
        <div className="relative">
            <div
                className={`absolute right-0 top-0 h-full ${barColor}`}
                style={{width: `${widthPct}%`}}
            />
            <div className="relative grid grid-cols-3 gap-2 px-4 py-1 text-xs font-mono hover:bg-white/[0.02]">
                <div className={priceColor}>
                    <div>{fmtAmount(level.price, 4)}</div>
                    {rqrxUsd && (
                        <div className="text-[10px] text-text-muted font-normal">
                            {fmtUSD(rqrxUsd)} / RQRX
                        </div>
                    )}
                </div>
                <div className="text-right text-text-primary">
                    {fmtAmount(level.base, 2)}
                </div>
                <div className="text-right text-text-secondary">
                    {fmtAmount(level.quote, 6)}
                </div>
            </div>
        </div>
    );
}
