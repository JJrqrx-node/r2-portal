// Settings popover — node switcher and quick links. Stays small to avoid
// dominating the layout. Node selection causes a full reconnect.

import {useState} from "react";
import {RQRX_NODES, getActiveNode, reconnect} from "../lib/chain";

interface Props {
    open: boolean;
    onClose: () => void;
}

export function SettingsPanel({open, onClose}: Props) {
    const [selected, setSelected] = useState(getActiveNode() || RQRX_NODES[0]);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    if (!open) return null;

    const apply = async () => {
        setBusy(true);
        setErr(null);
        try {
            await reconnect(selected);
            window.location.reload(); // simplest way to rebind all subscriptions
        } catch (e) {
            setErr(e instanceof Error ? e.message : "reconnect failed");
            setBusy(false);
        }
    };

    return (
        <div className="fixed inset-0 z-40 flex items-start justify-end p-6 pointer-events-none">
            <div
                className="pointer-events-auto w-[320px] bg-bg-panel border border-bg-border rounded-lg shadow-xl"
                role="dialog"
            >
                <div className="px-4 py-3 border-b border-bg-border flex items-center justify-between">
                    <div className="text-text-primary font-semibold text-sm">
                        Settings
                    </div>
                    <button
                        onClick={onClose}
                        className="text-text-muted hover:text-text-primary text-sm"
                    >
                        ✕
                    </button>
                </div>
                <div className="p-4 space-y-3">
                    <div>
                        <label className="text-text-muted text-[10px] uppercase tracking-wider">
                            Node
                        </label>
                        <select
                            value={selected}
                            onChange={e => setSelected(e.target.value)}
                            className="w-full mt-1 bg-bg-base border border-bg-border rounded px-2 py-1.5 text-xs font-mono text-text-primary focus:outline-none focus:border-accent-primary"
                        >
                            {RQRX_NODES.map(n => (
                                <option key={n} value={n}>
                                    {n}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="text-text-muted text-[10px] uppercase tracking-wider">
                            ETH/USD source
                        </label>
                        <div className="mt-1 text-xs font-mono text-text-secondary">
                            CoinGecko (free public API)
                        </div>
                    </div>
                    <button
                        onClick={apply}
                        disabled={busy}
                        className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 hover:bg-emerald-400"
                    >
                        {busy ? "Reconnecting…" : "Apply & reload"}
                    </button>
                    {err && (
                        <div className="text-accent-ask text-xs font-mono">
                            {err}
                        </div>
                    )}
                    <div className="text-text-muted text-[10px] leading-relaxed pt-1 border-t border-bg-border">
                        Chain ID locked to RQRX mainnet. All keys are encrypted
                        and stored locally in this browser only.
                    </div>
                </div>
            </div>
        </div>
    );
}
