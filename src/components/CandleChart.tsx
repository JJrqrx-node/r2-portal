// Candlestick chart using lightweight-charts. Wired to useCandles which
// pulls market history buckets and converts them to OHLC.

import {useEffect, useRef, useState} from "react";
import {createChart, CandlestickSeries} from "lightweight-charts";
import type {IChartApi, ISeriesApi, UTCTimestamp} from "lightweight-charts";
import BigNumber from "bignumber.js";
import {useCandles, type BucketSize} from "../hooks/useCandles";
import type {AssetInfo} from "../lib/chain";
import {fmtUSD} from "../lib/format";

interface Props {
    base: AssetInfo | null;
    quote: AssetInfo | null;
    ethUsd: number | null;
}

const BUCKETS: {label: string; value: BucketSize}[] = [
    {label: "1m", value: 60},
    {label: "5m", value: 300},
    {label: "1h", value: 3600},
    {label: "1d", value: 86400}
];

export function CandleChart({base, quote, ethUsd}: Props) {
    const [bucket, setBucket] = useState<BucketSize>(3600);
    const {candles, loading, error} = useCandles(base, quote, bucket);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

    // Initialize chart once.
    useEffect(() => {
        if (!containerRef.current) return;
        const chart = createChart(containerRef.current, {
            layout: {
                background: {color: "#0f1115"},
                textColor: "#a1a1aa"
            },
            grid: {
                vertLines: {color: "#1f2128"},
                horzLines: {color: "#1f2128"}
            },
            timeScale: {
                borderColor: "#27272a",
                timeVisible: true,
                secondsVisible: false
            },
            rightPriceScale: {
                borderColor: "#27272a"
            },
            crosshair: {mode: 1},
            autoSize: true
        });
        const series = chart.addSeries(CandlestickSeries, {
            upColor: "#22c55e",
            downColor: "#ef4444",
            borderUpColor: "#22c55e",
            borderDownColor: "#ef4444",
            wickUpColor: "#22c55e",
            wickDownColor: "#ef4444",
            priceFormat: {type: "price", precision: 2, minMove: 0.01}
        });
        chartRef.current = chart;
        seriesRef.current = series;

        const onResize = () => {
            if (containerRef.current && chartRef.current) {
                chartRef.current.applyOptions({
                    width: containerRef.current.clientWidth,
                    height: containerRef.current.clientHeight
                });
            }
        };
        window.addEventListener("resize", onResize);

        return () => {
            window.removeEventListener("resize", onResize);
            chart.remove();
            chartRef.current = null;
            seriesRef.current = null;
        };
    }, []);

    // Update candles when they change. We invert to RQETH-per-RQRX so the
    // chart reads "price of RQRX" — that's the orientation users care about.
    useEffect(() => {
        if (!seriesRef.current) return;
        const inverted = candles.map(c => ({
            time: c.time as UTCTimestamp,
            open: c.open > 0 ? 1 / c.open : 0,
            high: c.low > 0 ? 1 / c.low : 0,   // inversion flips high/low
            low: c.high > 0 ? 1 / c.high : 0,
            close: c.close > 0 ? 1 / c.close : 0
        }));
        // If ETH/USD is known, scale to USD directly so the price axis is fiat.
        const scaled = ethUsd
            ? inverted.map(c => ({
                  time: c.time,
                  open: c.open * ethUsd,
                  high: c.high * ethUsd,
                  low: c.low * ethUsd,
                  close: c.close * ethUsd
              }))
            : inverted;
        seriesRef.current.setData(scaled);
        if (scaled.length > 0 && chartRef.current) {
            chartRef.current.timeScale().fitContent();
        }
    }, [candles, ethUsd]);

    const last = candles.length > 0 ? candles[candles.length - 1] : null;
    const lastUsd =
        last && last.close > 0 && ethUsd
            ? new BigNumber(1).div(last.close).times(ethUsd)
            : null;

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg flex flex-col min-h-[400px]">
            <div className="px-4 py-3 border-b border-bg-border flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-3">
                    <div className="text-text-primary font-semibold text-sm">
                        Price chart
                    </div>
                    {lastUsd && (
                        <div className="text-text-muted text-xs font-mono">
                            last {fmtUSD(lastUsd)} / RQRX
                        </div>
                    )}
                </div>
                <div className="flex gap-1">
                    {BUCKETS.map(b => (
                        <button
                            key={b.value}
                            onClick={() => setBucket(b.value)}
                            className={
                                "px-2 py-0.5 text-xs font-mono rounded " +
                                (bucket === b.value
                                    ? "bg-accent-primary/20 text-accent-primary"
                                    : "text-text-muted hover:text-text-primary hover:bg-white/[0.03]")
                            }
                        >
                            {b.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="relative flex-1 min-h-[360px]">
                <div ref={containerRef} className="absolute inset-0" />
                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center text-text-muted text-xs pointer-events-none">
                        Loading candles…
                    </div>
                )}
                {error && (
                    <div className="absolute inset-0 flex items-center justify-center text-accent-ask text-xs pointer-events-none">
                        {error}
                    </div>
                )}
                {!loading && !error && candles.length === 0 && (
                    <div className="absolute inset-0 flex items-center justify-center text-text-muted text-xs pointer-events-none">
                        No history in selected window
                    </div>
                )}
            </div>
        </div>
    );
}
