import {useState} from "react";
import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fmtAmount, fmtUSD, fmtUSDFixed} from "../lib/format";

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

// Order book — USD-first. Collapsed by default to just best bid + best ask
// with the spread between them. Click the chevron in the header to expand
// the full ladder. Any visible row is clickable to prefill the trade form.
export function OrderBook({snapshot, ethUsd, onFill}: Props) {
    const [expanded, setExpanded] = useState(false);

    if (!snapshot) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-6">
                <div className="text-text-muted text-sm">Loading order book…</div>
            </div>
        );
    }

    const {book, base, quote} = snapshot;
    // R-Squared book semantics (verified against live fills):
    //   - book.bids[] = SELLERS of RQRX (the conventional ASK side)
    //   - book.asks[] = BUYERS  of RQRX (the conventional BID side)
    // We label UI rows by their conventional meaning so users see
    // "Best Ask" = cheapest seller and "Best Bid" = highest buyer.
    //
    // uiAsks (sellers) are sorted cheapest-USD first in book.bids; we
    // reverse to put cheapest at the BOTTOM of the ask ladder (closest to
    // the spread row), which is conventional rendering.
    const uiAsks = [...book.bids].reverse();
    const uiBids = book.asks;

    type Row = {
        price: BigNumber;           // native: RQRX per RQETH
        baseAmt: BigNumber;         // RQRX
        quoteAmt: BigNumber;        // RQETH
        usdPrice: BigNumber | null; // USD per RQRX
        usdSize: BigNumber | null;  // USD value of size at this level
        cumUsd: BigNumber | null;   // running sum of usdSize from best level
    };

    function build(levels: typeof uiBids, fromBestAtIndex0: boolean): Row[] {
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
        return fromBestAtIndex0 ? built : built.reverse();
    }

    // uiAsks: top-best is at the end after reverse, so fromBestAtIndex0=false
    // uiBids: book.asks is already best-first, so fromBestAtIndex0=true
    const askRows = build(uiAsks, false);
    const bidRows = build(uiBids, true);

    // Depth-bar normalization — only used in expanded mode.
    const allCum = [...askRows, ...bidRows]
        .map(r => (r.cumUsd ? r.cumUsd.toNumber() : 0))
        .filter(n => isFinite(n));
    const maxCum = allCum.length ? Math.max(...allCum) : 0;

    // Best levels for the collapsed view.
    // uiAsks were reversed (best at end), so best ask row is the last.
    const bestAsk = askRows.length ? askRows[askRows.length - 1] : null;
    const bestBid = bidRows.length ? bidRows[0] : null;

    // Spread is computed in USD where best-ask should be > best-bid.
    // (In native RQRX/RQETH the relationship inverts because higher native
    // = lower USD/RQRX, so we no longer compute a native percentage here.)
    const spreadUsdStr =
        bestBid && bestAsk && bestAsk.usdPrice && bestBid.usdPrice
            ? fmtUSD(bestAsk.usdPrice.minus(bestBid.usdPrice))
            : null;
    const spreadStr =
        bestBid && bestAsk && bestAsk.usdPrice && bestBid.usdPrice && bestBid.usdPrice.gt(0)
            ? bestAsk.usdPrice
                  .minus(bestBid.usdPrice)
                  .div(bestBid.usdPrice)
                  .times(100)
                  .toFixed(2) + "%"
            : "—";

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg overflow-hidden">
            <button
                type="button"
                onClick={() => setExpanded(e => !e)}
                className="w-full px-4 py-3 border-b border-bg-border flex items-center justify-between hover:bg-white/[0.02] transition"
                aria-expanded={expanded}
            >
                <div className="flex items-center gap-2">
                    <span className="text-text-primary font-semibold text-sm">
                        Order Book
                    </span>
                    <span
                        className={
                            "text-text-muted text-xs transition-transform " +
                            (expanded ? "rotate-180" : "")
                        }
                    >
                        ▾
                    </span>
                </div>
                <div className="text-text-muted text-xs font-mono">
                    {base.symbol}/{quote.symbol}
                </div>
            </button>

            {expanded && (
                <div className="grid grid-cols-3 gap-2 px-4 py-2 text-[10px] uppercase tracking-wider text-text-muted border-b border-bg-border font-mono">
                    <div>Price (USD)</div>
                    <div className="text-right">Size (USD)</div>
                    <div className="text-right">Total (USD)</div>
                </div>
            )}

            {expanded ? (
                <>
                    <div>
                        {askRows.map((r, i) => (
                            <Row
                                key={`a${i}`}
                                row={r}
                                side="ask"
                                maxCum={maxCum}
                                onFill={onFill}
                                compact={false}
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
                                compact={false}
                            />
                        ))}
                    </div>
                </>
            ) : (
                <div>
                    {bestAsk ? (
                        <Row
                            row={bestAsk}
                            side="ask"
                            maxCum={0}
                            onFill={onFill}
                            compact={true}
                        />
                    ) : (
                        <div className="px-4 py-2 text-xs text-text-muted font-mono">
                            No asks
                        </div>
                    )}

                    <div className="px-4 py-2 border-y border-bg-border bg-bg-elevated flex items-center justify-between text-xs font-mono">
                        <span className="text-text-muted">Spread</span>
                        <span className="text-text-primary">
                            {spreadUsdStr ? `${spreadUsdStr} · ` : ""}
                            {spreadStr}
                        </span>
                    </div>

                    {bestBid ? (
                        <Row
                            row={bestBid}
                            side="bid"
                            maxCum={0}
                            onFill={onFill}
                            compact={true}
                        />
                    ) : (
                        <div className="px-4 py-2 text-xs text-text-muted font-mono">
                            No bids
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function Row({
    row,
    side,
    maxCum,
    onFill,
    compact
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
    compact: boolean;
}) {
    const cumN = row.cumUsd ? row.cumUsd.toNumber() : 0;
    const widthPct = maxCum > 0 ? (cumN / maxCum) * 100 : 0;
    const barColor = side === "bid" ? "bg-accent-bid/10" : "bg-accent-ask/10";
    const priceColor =
        side === "bid" ? "text-accent-bid" : "text-accent-ask";

    // Clicking an ask = taker buy at that price.
    // Clicking a bid = taker sell at that price.
    // Use the level's own size (not cumulative) — clearer UX.
    const clickable = !!onFill && !!row.usdPrice;
    const handleClick = () => {
        if (!onFill || !row.usdPrice) return;
        onFill({
            side: side === "ask" ? "buy" : "sell",
            usdPrice: row.usdPrice.toFixed(6),
            usdSize: row.usdSize ? row.usdSize.toFixed(2) : undefined
        });
    };
    const handleKey = (e: React.KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClick();
        }
    };

    if (compact) {
        // Larger, two-column row for the collapsed best-bid / best-ask view.
        return (
            <div
                role={clickable ? "button" : undefined}
                tabIndex={clickable ? 0 : undefined}
                onClick={clickable ? handleClick : undefined}
                onKeyDown={clickable ? handleKey : undefined}
                title={
                    clickable
                        ? side === "ask"
                            ? "Click to buy at this price"
                            : "Click to sell at this price"
                        : undefined
                }
                className={
                    "flex items-center justify-between px-4 py-3 font-mono hover:bg-white/[0.04] " +
                    (clickable ? "cursor-pointer select-none" : "")
                }
            >
                <div>
                    <div className="text-[9px] uppercase tracking-wider text-text-muted">
                        {side === "ask" ? "Best Ask" : "Best Bid"}
                    </div>
                    <div className={`${priceColor} text-base font-semibold`}>
                        {row.usdPrice ? fmtUSDFixed(row.usdPrice, 3) : "—"}
                    </div>
                    <div className="text-[10px] text-text-muted">
                        {fmtAmount(row.price.toFixed(3), 3)} {side === "ask" ? "ask" : "bid"}
                    </div>
                </div>
                <div className="text-right">
                    <div className="text-text-primary text-sm">
                        {row.usdSize ? fmtUSDFixed(row.usdSize, 2) : "—"}
                    </div>
                    <div className="text-[10px] text-text-muted">
                        {fmtAmount(row.baseAmt.toFixed(0), 0)} RQRX
                    </div>
                </div>
            </div>
        );
    }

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
                            ? "Click to buy at this price"
                            : "Click to sell at this price"
                        : undefined
                }
                className={
                    "relative grid grid-cols-3 gap-2 px-4 py-1 text-xs font-mono hover:bg-white/[0.04] " +
                    (clickable ? "cursor-pointer select-none" : "")
                }
            >
                <div className={priceColor}>
                    <div>{row.usdPrice ? fmtUSDFixed(row.usdPrice, 3) : "—"}</div>
                    <div className="text-[10px] text-text-muted font-normal">
                        {fmtAmount(row.price.toFixed(3), 3)}
                    </div>
                </div>
                <div className="text-right text-text-primary">
                    <div>{row.usdSize ? fmtUSDFixed(row.usdSize, 2) : "—"}</div>
                    <div className="text-[10px] text-text-muted font-normal">
                        {fmtAmount(row.baseAmt.toFixed(0), 0)} RQRX
                    </div>
                </div>
                <div className="text-right text-text-secondary">
                    <div>{row.cumUsd ? fmtUSDFixed(row.cumUsd, 2) : "—"}</div>
                </div>
            </div>
        </div>
    );
}
