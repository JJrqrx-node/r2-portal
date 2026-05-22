// Account balances. Pulls from useAccountData (live polled).
// USD is overlaid using ETH/USD: RQETH = 1:1 to ETH, and RQRX uses
// the current ticker mid-price.

import BigNumber from "bignumber.js";
import type {AssetInfo} from "../lib/chain";
import type {MarketSnapshot} from "../hooks/useMarket";
import type {FullAccount} from "../lib/chain";
import {fromChainUnits} from "../lib/tx";
import {fmtAmount, fmtUSD} from "../lib/format";

interface Props {
    accountData: FullAccount | null;
    snapshot: MarketSnapshot | null;
    ethUsd: number | null;
    locked: boolean;
}

// Map asset id -> asset info pulled from current market snapshot so we
// don't need to fetch metadata for every balance line.
function assetIndex(snapshot: MarketSnapshot | null): Record<string, AssetInfo> {
    if (!snapshot) return {};
    return {
        [snapshot.base.id]: snapshot.base,
        [snapshot.quote.id]: snapshot.quote
    };
}

export function BalancesPanel({accountData, snapshot, ethUsd, locked}: Props) {
    if (locked) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-primary font-semibold text-sm mb-1">
                    Balances
                </div>
                <div className="text-text-muted text-xs">
                    Unlock a wallet to view balances.
                </div>
            </div>
        );
    }
    if (!accountData) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-primary font-semibold text-sm mb-1">
                    Balances
                </div>
                <div className="text-text-muted text-xs">Loading…</div>
            </div>
        );
    }

    const idx = assetIndex(snapshot);
    // RQRX/USD = (1 / latestPrice) * ethUsd, since latest is RQRX per RQETH.
    const latest = snapshot ? new BigNumber(snapshot.ticker.latest) : null;
    const rqrxUsd =
        ethUsd !== null && latest && latest.gt(0)
            ? new BigNumber(1).div(latest).times(ethUsd)
            : null;

    let totalUsd = new BigNumber(0);
    const rows = accountData.balances
        .map(b => {
            const asset = idx[b.asset_id];
            if (!asset) return null;
            const human = new BigNumber(
                fromChainUnits(b.amount, asset.precision)
            );
            let usd: BigNumber | null = null;
            if (asset.symbol === "RQETH" && ethUsd !== null) {
                usd = human.times(ethUsd);
            } else if (asset.symbol === "RQRX" && rqrxUsd) {
                usd = human.times(rqrxUsd);
            }
            if (usd) totalUsd = totalUsd.plus(usd);
            return {symbol: asset.symbol, amount: human, usd};
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
                <div className="text-text-primary font-semibold text-sm">
                    Balances
                </div>
                <div className="text-accent-primary font-mono text-sm">
                    {fmtUSD(totalUsd)}
                </div>
            </div>
            {rows.length === 0 ? (
                <div className="text-text-muted text-xs">
                    No RQRX / RQETH balance on this account.
                </div>
            ) : (
                <ul className="space-y-2">
                    {rows.map(r => (
                        <li
                            key={r.symbol}
                            className="flex items-center justify-between"
                        >
                            <div className="text-text-secondary text-xs font-mono">
                                {r.symbol}
                            </div>
                            <div className="text-right">
                                <div className="font-mono text-sm text-text-primary">
                                    {fmtAmount(r.amount.toFixed(8), 8)}
                                </div>
                                {r.usd && (
                                    <div className="text-text-muted text-[10px] font-mono">
                                        {fmtUSD(r.usd)}
                                    </div>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
