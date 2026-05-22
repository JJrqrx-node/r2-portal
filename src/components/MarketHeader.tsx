import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fmtAmount, fmtPercent, fmtUSD} from "../lib/format";

interface Props {
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
}

// Header for the current trading pair. Each on-chain value is paired
// with its USD equivalent so a new user can read the page without
// learning what an RQETH is worth in fiat first.
export function MarketHeader({snapshot, ethUsd}: Props) {
    if (!snapshot) {
        return (
            <div className="border-b border-bg-border bg-bg-panel px-6 py-4">
                <div className="text-text-muted text-sm">Loading market…</div>
            </div>
        );
    }

    const {ticker, base, quote} = snapshot;

    // Price returned is RQRX per RQETH (base/quote). Invert for "1 RQRX in RQETH".
    const rqrxPerRqeth = new BigNumber(ticker.latest);
    const rqethPerRqrx = rqrxPerRqeth.gt(0)
        ? new BigNumber(1).div(rqrxPerRqeth)
        : new BigNumber(0);
    const rqrxUsd = ethUsd !== null ? rqethPerRqrx.times(ethUsd) : null;
    const rqethUsd = ethUsd !== null ? new BigNumber(ethUsd) : null;

    const change = new BigNumber(ticker.percent_change);
    const changeColor = change.gte(0) ? "text-accent-bid" : "text-accent-ask";

    // Quote volume is in RQETH; convert to USD.
    const quoteVolUsd =
        ethUsd !== null
            ? new BigNumber(ticker.quote_volume).times(ethUsd)
            : null;

    return (
        <div className="border-b border-bg-border bg-bg-panel">
            <div className="px-6 py-4 flex flex-wrap items-end gap-x-10 gap-y-3">
                <div>
                    <div className="text-text-muted text-xs uppercase tracking-wider mb-1">
                        Pair
                    </div>
                    <div className="text-2xl font-semibold text-text-primary">
                        {base.symbol}
                        <span className="text-text-muted mx-1.5">/</span>
                        {quote.symbol}
                    </div>
                </div>

                <Stat label={`1 ${base.symbol}`}>
                    <div className="font-mono text-text-primary">
                        {rqethPerRqrx.toFixed(8)}{" "}
                        <span className="text-text-muted text-xs">{quote.symbol}</span>
                    </div>
                    <div className="text-accent-primary text-sm font-mono">
                        {fmtUSD(rqrxUsd)}
                    </div>
                </Stat>

                <Stat label={`1 ${quote.symbol}`}>
                    <div className="font-mono text-text-primary">
                        {fmtAmount(rqrxPerRqeth.toFixed(2), 2)}{" "}
                        <span className="text-text-muted text-xs">{base.symbol}</span>
                    </div>
                    <div className="text-accent-primary text-sm font-mono">
                        {fmtUSD(rqethUsd)}
                    </div>
                </Stat>

                <Stat label="24h change">
                    <div className={`font-mono ${changeColor}`}>
                        {fmtPercent(ticker.percent_change)}
                    </div>
                </Stat>

                <Stat label={`24h volume (${base.symbol})`}>
                    <div className="font-mono text-text-primary">
                        {fmtAmount(ticker.base_volume, 2)}
                    </div>
                    <div className="text-text-muted text-xs font-mono">
                        ≈ {fmtUSD(quoteVolUsd)}
                    </div>
                </Stat>
            </div>
        </div>
    );
}

function Stat({label, children}: {label: string; children: React.ReactNode}) {
    return (
        <div>
            <div className="text-text-muted text-xs uppercase tracking-wider mb-1">
                {label}
            </div>
            <div className="text-base">{children}</div>
        </div>
    );
}
