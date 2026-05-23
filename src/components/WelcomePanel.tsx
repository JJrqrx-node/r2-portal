// First-run orientation panel.
//
// Shown to brand-new visitors who land on the chart + order book with no
// idea what RQRX is or what they can do here. Dismissal is sticky via
// localStorage so returning users don't see it.
//
// Design: emerald-accented card; concise; one paragraph of context plus a
// short three-bullet "what you can do" list. Two actions: "Got it" (dismiss)
// and "Read terms" (link to terms modal).

import {useEffect, useState} from "react";

const STORAGE_KEY = "r2dex.welcome.dismissed.v1";

export function welcomeDismissed(): boolean {
    try {
        return localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
        return false;
    }
}

interface WelcomePanelProps {
    onOpenTerms?: () => void;
}

export function WelcomePanel({onOpenTerms}: WelcomePanelProps) {
    const [hidden, setHidden] = useState<boolean>(true);

    useEffect(() => {
        // Defer to client to avoid SSR flash; we already render an SPA so
        // this is a defensive check.
        setHidden(welcomeDismissed());
    }, []);

    if (hidden) return null;

    const dismiss = () => {
        try {
            localStorage.setItem(STORAGE_KEY, "1");
        } catch {
            // ignore quota / private-mode errors
        }
        setHidden(true);
    };

    return (
        <div className="bg-gradient-to-br from-accent-primary/10 to-bg-panel border border-accent-primary/30 rounded-lg p-4 relative">
            <button
                onClick={dismiss}
                aria-label="Dismiss welcome"
                className="absolute top-2 right-3 text-text-muted hover:text-text-primary text-lg leading-none"
            >
                ×
            </button>
            <div className="text-text-primary font-semibold text-sm mb-1">
                Welcome to R2 DEX
            </div>
            <div className="text-xs text-text-secondary leading-relaxed mb-3">
                R2 DEX is an independent, non-custodial interface to the{" "}
                <span className="text-text-primary">R-Squared</span> blockchain.
                You can create a wallet, hold and trade{" "}
                <span className="text-accent-primary font-mono">RQRX</span> and{" "}
                <span className="text-accent-primary font-mono">RQETH</span>,
                and place orders directly on the on-chain order book. Your
                brain key never touches our servers — self-custody only.
            </div>
            <ul className="text-[11px] text-text-secondary space-y-1 mb-3 list-none">
                <li className="flex gap-2">
                    <span className="text-accent-primary">›</span>
                    <span>
                        <span className="text-text-primary font-medium">
                            Create a wallet
                        </span>{" "}
                        — we cover the on-chain registration fee. You get a
                        16-word brain key; save it offline.
                    </span>
                </li>
                <li className="flex gap-2">
                    <span className="text-accent-primary">›</span>
                    <span>
                        <span className="text-text-primary font-medium">
                            Trade
                        </span>{" "}
                        — buy or sell against the live order book. Use{" "}
                        <span className="text-text-primary">Best offer</span>{" "}
                        for a quick fill, or set your own price.
                    </span>
                </li>
                <li className="flex gap-2">
                    <span className="text-accent-primary">›</span>
                    <span>
                        <span className="text-text-primary font-medium">
                            Deposit / withdraw
                        </span>{" "}
                        — use the official Bridge (link in the footer) to move
                        funds between RQRX and Ethereum.
                    </span>
                </li>
            </ul>
            <div className="flex items-center gap-2">
                <button
                    onClick={dismiss}
                    className="bg-accent-primary text-bg-base font-semibold text-xs px-3 py-1.5 rounded hover:bg-emerald-400"
                >
                    Got it
                </button>
                {onOpenTerms && (
                    <button
                        onClick={onOpenTerms}
                        className="text-xs text-text-secondary hover:text-text-primary px-2 py-1.5"
                    >
                        Read terms &amp; risk
                    </button>
                )}
                <a
                    href="https://portal.rsquared.digital/deposit/new"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-text-secondary hover:text-text-primary px-2 py-1.5 ml-auto"
                >
                    Official Bridge →
                </a>
            </div>
        </div>
    );
}
