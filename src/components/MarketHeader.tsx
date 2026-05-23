import BigNumber from "bignumber.js";
import type {MarketSnapshot} from "../hooks/useMarket";
import {fmtAmount, fmtPercent, fmtUSD} from "../lib/format";

interface Props {
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
}

// Header for the current trading pair. USD is the primary display unit
// for every value; the native chain figure is shown beneath in a smaller
// muted style so power users still see the on-chain numbers.
export function MarketHeader({snapshot, ethUsd}: Props) {
    if (!snapshot) {
        return (
            <div className="border-b border-bg-border bg-bg-panel px-6 py-4">
                <div className="text-text-muted text-sm">Loading market…</div>
            </div>
        );
    }

    const {ticker, base} = snapshot;

    // Price returned is RQRX per RQETH (base/quote). Invert for "1 RQRX in RQETH".
    const rqrxPerRqeth = new BigNumber(ticker.latest);
    const rqethPerRqrx = rqrxPerRqeth.gt(0)
        ? new BigNumber(1).div(rqrxPerRqeth)
        : new BigNumber(0);
    const rqrxUsd = ethUsd !== null ? rqethPerRqrx.times(ethUsd) : null;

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
                <Stat label={`${base.symbol} price`}>
                    <div className="font-mono text-text-primary text-2xl">
                        {fmtUSD(rqrxUsd)}
                    </div>
                </Stat>

                <Stat label="24h volume">
                    <div className="font-mono text-text-primary text-2xl">
                        {fmtUSD(quoteVolUsd)}
                    </div>
                    <div className="text-text-muted text-[10px] font-mono">
                        {fmtAmount(ticker.base_volume, 2)} {base.symbol}
                    </div>
                </Stat>

                <Stat label="24h change">
                    <div className={`font-mono text-2xl ${changeColor}`}>
                        {fmtPercent(ticker.percent_change)}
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
