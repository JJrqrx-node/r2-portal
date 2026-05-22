// EES bridge stub. The R-Squared EES (Entrance/Exit Service) bridges native
// ETH and RQETH 1:1, and similarly for other supported assets. We surface
// links to the official portal flow rather than implementing the full bridge
// here — it requires the EES backend to issue deposit addresses and we want
// this build to stay anonymous and read-only on that surface.

interface Props {
    open: boolean;
    onClose: () => void;
}

export function BridgePanel({open, onClose}: Props) {
    if (!open) return null;
    return (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-6 bg-black/60 backdrop-blur-sm">
            <div
                className="w-full max-w-md bg-bg-panel border border-bg-border rounded-lg shadow-xl"
                role="dialog"
            >
                <div className="px-5 py-3 border-b border-bg-border flex items-center justify-between">
                    <div className="text-text-primary font-semibold">
                        Bridge ETH ↔ RQETH
                    </div>
                    <button
                        onClick={onClose}
                        className="text-text-muted hover:text-text-primary"
                    >
                        ✕
                    </button>
                </div>
                <div className="p-5 space-y-4 text-sm">
                    <p className="text-text-secondary">
                        The R-Squared bridge (EES) lets you move native ETH and
                        ERC-20s onto the RQRX chain as <span className="font-mono text-text-primary">RQETH</span> 1:1 (and back).
                    </p>
                    <ul className="text-text-secondary text-xs space-y-1 list-disc list-inside">
                        <li>Deposits require an account-specific bridge address from the EES backend.</li>
                        <li>Withdrawals burn RQETH and pay out native ETH minus chain fees.</li>
                        <li>Allow ~5-15 minutes for confirmation on both legs.</li>
                    </ul>
                    <div className="rounded bg-bg-base border border-bg-border p-3 text-xs">
                        <div className="text-text-muted mb-1 uppercase tracking-wider">
                            Use the official bridge UI
                        </div>
                        <a
                            href="https://portal.rsquared.digital/deposit-withdraw"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent-primary hover:underline font-mono break-all"
                        >
                            portal.rsquared.digital/deposit-withdraw
                        </a>
                    </div>
                    <div className="text-text-muted text-[11px] leading-relaxed">
                        This portal is an alternative front-end focused on trading
                        and USD pricing. Bridge transactions are best done from
                        the canonical R-Squared interface, which speaks directly
                        to the EES backend.
                    </div>
                </div>
            </div>
        </div>
    );
}
