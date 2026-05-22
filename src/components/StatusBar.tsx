import {getActiveNode} from "../lib/chain";

interface Props {
    status: "connecting" | "live" | "error";
    ethUsd: number | null;
    ethError: string | null;
    lastUpdated: Date | null;
}

export function StatusBar({status, ethUsd, ethError, lastUpdated}: Props) {
    const node = getActiveNode();
    const dotColor =
        status === "live"
            ? "bg-accent-bid"
            : status === "connecting"
              ? "bg-accent-primary"
              : "bg-accent-ask";

    return (
        <div className="border-t border-bg-border bg-bg-panel px-6 py-2 flex items-center justify-between text-xs text-text-muted font-mono">
            <div className="flex items-center gap-2">
                <span
                    className={`inline-block w-1.5 h-1.5 rounded-full ${dotColor}`}
                />
                <span>{status === "live" ? "Connected" : status}</span>
                {node && <span className="text-text-secondary">{node}</span>}
            </div>
            <div className="flex items-center gap-4">
                <span>
                    ETH/USD:{" "}
                    {ethUsd !== null ? (
                        <span className="text-text-primary">
                            ${ethUsd.toLocaleString()}
                        </span>
                    ) : ethError ? (
                        <span className="text-accent-ask">offline</span>
                    ) : (
                        "loading…"
                    )}
                </span>
                {lastUpdated && (
                    <span>
                        Updated {lastUpdated.toLocaleTimeString()}
                    </span>
                )}
            </div>
        </div>
    );
}
