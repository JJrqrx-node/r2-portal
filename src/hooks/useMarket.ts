// Live market data with WebSocket subscription.
// Strategy:
//   - On mount: connect, look up base/quote assets, fetch initial ticker +
//     order book, fetch recent trade history.
//   - subscribe_to_market: any time the chain notifies of fill orders or
//     book deltas, re-fetch ticker + book (cheap, ~30 KB). This is the
//     pattern used by the upstream bitshares-ui — relying on the notice
//     payload directly to mutate state is much more code for marginal gain.

import {useEffect, useRef, useState} from "react";
import {
    connect,
    getAssets,
    getOrderBook,
    getRecentTrades,
    getTicker,
    subscribeToMarket,
    type AssetInfo,
    type OrderBook,
    type Ticker
} from "../lib/chain";

export interface MarketSnapshot {
    base: AssetInfo;
    quote: AssetInfo;
    ticker: Ticker;
    book: OrderBook;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    trades: any[];
}

export function useMarket(
    baseSymbol: string,
    quoteSymbol: string
): {
    snapshot: MarketSnapshot | null;
    status: "connecting" | "live" | "error";
    error: string | null;
} {
    const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
    const [status, setStatus] =
        useState<"connecting" | "live" | "error">("connecting");
    const [error, setError] = useState<string | null>(null);
    const cancelled = useRef(false);
    // Debounce: bunch up rapid notifications into one refresh.
    const refreshTimer = useRef<number | null>(null);

    useEffect(() => {
        cancelled.current = false;
        let unsubscribe: (() => Promise<void>) | null = null;
        let assetsRef: {base: AssetInfo; quote: AssetInfo} | null = null;

        const refresh = async () => {
            if (!assetsRef || cancelled.current) return;
            try {
                const [ticker, book, trades] = await Promise.all([
                    getTicker(baseSymbol, quoteSymbol),
                    getOrderBook(baseSymbol, quoteSymbol, 25),
                    getRecentTrades(assetsRef.base.id, assetsRef.quote.id, 30)
                ]);
                if (cancelled.current) return;
                setSnapshot({
                    base: assetsRef.base,
                    quote: assetsRef.quote,
                    ticker,
                    book,
                    trades
                });
                setStatus("live");
                setError(null);
            } catch (e) {
                if (cancelled.current) return;
                setError(e instanceof Error ? e.message : "refresh failed");
            }
        };

        const scheduleRefresh = () => {
            if (refreshTimer.current !== null) return;
            refreshTimer.current = window.setTimeout(() => {
                refreshTimer.current = null;
                refresh();
            }, 250);
        };

        (async () => {
            try {
                await connect();
                const [base, quote] = await getAssets([baseSymbol, quoteSymbol]);
                if (cancelled.current) return;
                if (!base || !quote) throw new Error("asset not found");
                assetsRef = {base, quote};

                await refresh();

                // Subscribe — any notice triggers a debounced refresh.
                unsubscribe = await subscribeToMarket(
                    baseSymbol,
                    quoteSymbol,
                    scheduleRefresh
                );

                // Safety net: refresh every 15s even without notifications.
                const safety = window.setInterval(refresh, 15_000);
                const origUnsub = unsubscribe;
                unsubscribe = async () => {
                    window.clearInterval(safety);
                    await origUnsub?.();
                };
            } catch (e) {
                setStatus("error");
                setError(e instanceof Error ? e.message : "connect failed");
            }
        })();

        return () => {
            cancelled.current = true;
            if (refreshTimer.current !== null) {
                window.clearTimeout(refreshTimer.current);
            }
            unsubscribe?.();
        };
    }, [baseSymbol, quoteSymbol]);

    return {snapshot, status, error};
}
