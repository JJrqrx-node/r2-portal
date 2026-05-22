// Candlestick data hook. Fetches market history buckets and converts to
// the shape lightweight-charts expects: {time, open, high, low, close}.

import {useEffect, useState} from "react";
import BigNumber from "bignumber.js";
import {
    connect,
    getMarketHistory,
    type AssetInfo
} from "../lib/chain";

export interface Candle {
    time: number;        // unix seconds
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

export type BucketSize = 60 | 300 | 3600 | 86400;

// price = base / quote (RQRX per RQETH). Same orientation as the ticker.
function priceOf(
    base: BigNumber.Value,
    quote: BigNumber.Value,
    basePrec: number,
    quotePrec: number
): number {
    const b = new BigNumber(base).div(new BigNumber(10).pow(basePrec));
    const q = new BigNumber(quote).div(new BigNumber(10).pow(quotePrec));
    if (q.isZero()) return 0;
    return b.div(q).toNumber();
}

export function useCandles(
    base: AssetInfo | null,
    quote: AssetInfo | null,
    bucket: BucketSize = 3600
): {candles: Candle[]; loading: boolean; error: string | null} {
    const [candles, setCandles] = useState<Candle[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!base || !quote) return;
        let cancelled = false;
        setLoading(true);
        setError(null);

        (async () => {
            try {
                await connect();
                const end = new Date();
                // Fetch ~200 buckets of history.
                const start = new Date(end.getTime() - bucket * 1000 * 200);
                const raw = await getMarketHistory(
                    base.id,
                    quote.id,
                    bucket,
                    start.toISOString().split(".")[0],
                    end.toISOString().split(".")[0]
                );
                if (cancelled) return;

                const out: Candle[] = raw.map(b => {
                    const open = priceOf(
                        b.open_base,
                        b.open_quote,
                        base.precision,
                        quote.precision
                    );
                    const close = priceOf(
                        b.close_base,
                        b.close_quote,
                        base.precision,
                        quote.precision
                    );
                    const high = priceOf(
                        b.high_base,
                        b.high_quote,
                        base.precision,
                        quote.precision
                    );
                    const low = priceOf(
                        b.low_base,
                        b.low_quote,
                        base.precision,
                        quote.precision
                    );
                    return {
                        time: Math.floor(new Date(b.key.open + "Z").getTime() / 1000),
                        open,
                        close,
                        high,
                        low,
                        volume: new BigNumber(b.base_volume)
                            .div(new BigNumber(10).pow(base.precision))
                            .toNumber()
                    };
                });
                out.sort((a, b) => a.time - b.time);
                setCandles(out);
            } catch (e) {
                if (!cancelled) {
                    setError(e instanceof Error ? e.message : "history failed");
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [base, quote, bucket]);

    return {candles, loading, error};
}
