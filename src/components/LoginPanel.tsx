// Brain-key-only login + faucet-based wallet creation.
//
// Two tabs: "Sign in" (paste a brain key) and "Create wallet" (generate a
// fresh brain key and register on chain via the R-Squared faucet). Neither
// path persists anything beyond the in-memory session — refreshing this
// page or clicking "Lock" signs the user out.

import {useState} from "react";
import {useWallet} from "../hooks/useWallet";
import {SignupPanel} from "./SignupPanel";

type Tab = "signin" | "create";

export function LoginPanel() {
    const {session, loginWithBrainKey, lock} = useWallet();

    const [tab, setTab] = useState<Tab>("signin");
    const [name, setName] = useState("");
    const [brainkey, setBrainkey] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    if (session) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="flex items-center justify-between mb-2">
                    <div className="text-text-primary font-semibold text-sm">
                        Wallet
                    </div>
                    <button
                        onClick={lock}
                        className="text-xs text-text-muted hover:text-accent-ask"
                    >
                        Lock
                    </button>
                </div>
                <div className="text-text-secondary text-xs">Signed in as</div>
                <div className="text-accent-primary font-mono text-base mt-0.5">
                    {session.name}
                </div>
                <div className="text-text-muted text-[10px] font-mono mt-1">
                    {session.accountId || "—"}
                </div>
                <div className="text-text-muted text-[10px] leading-relaxed pt-3 mt-3 border-t border-bg-border">
                    Session is in memory only. Closing this tab or clicking
                    Lock will sign you out — you'll need to paste your brain
                    key again to return.
                </div>
            </div>
        );
    }

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setErr(null);
        setBusy(true);
        try {
            await loginWithBrainKey(name.trim(), brainkey);
            // After success the brain key in component state is no longer
            // needed; wipe it so it can't be read back from React devtools.
            setBrainkey("");
        } catch (e) {
            setErr(e instanceof Error ? e.message : "failed");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
                <div className="text-text-primary font-semibold text-sm">
                    Wallet access
                </div>
            </div>

            <div className="flex gap-1 mb-3 text-[10px] font-mono">
                {(
                    [
                        {key: "signin", label: "Sign in"},
                        {key: "create", label: "Create wallet"}
                    ] as {key: Tab; label: string}[]
                ).map(t => (
                    <button
                        key={t.key}
                        onClick={() => {
                            setTab(t.key);
                            setErr(null);
                        }}
                        className={
                            "px-2 py-0.5 rounded " +
                            (tab === t.key
                                ? "bg-accent-primary/20 text-accent-primary"
                                : "text-text-muted hover:text-text-primary")
                        }
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            {tab === "signin" && (
                <>
                    <form onSubmit={submit} className="space-y-2">
                        <input
                            autoComplete="off"
                            spellCheck={false}
                            value={name}
                            onChange={e => setName(e.target.value)}
                            placeholder="account name"
                            className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                        />
                        <textarea
                            autoComplete="off"
                            spellCheck={false}
                            value={brainkey}
                            onChange={e => setBrainkey(e.target.value)}
                            placeholder="brain key — 16 words separated by spaces"
                            rows={4}
                            className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                        />
                        <button
                            type="submit"
                            disabled={busy || !name || !brainkey}
                            className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-amber-400"
                        >
                            {busy ? "Verifying on chain…" : "Sign in"}
                        </button>
                    </form>

                    {err && (
                        <div className="text-accent-ask text-xs font-mono mt-2 break-words">
                            {err}
                        </div>
                    )}

                    <div className="text-text-muted text-[10px] leading-relaxed pt-3 mt-3 border-t border-bg-border space-y-1">
                        <div>
                            Your brain key is the master secret for this
                            account. Keep it offline.
                        </div>
                        <div>
                            This portal derives keys locally in your browser
                            and holds them in memory only. We do not store,
                            log, sync, or transmit your brain key. Refreshing
                            this page signs you out.
                        </div>
                    </div>
                </>
            )}

            {tab === "create" && (
                <SignupPanel
                    onDone={() => {
                        // session state updates via the hook; nothing to do
                    }}
                />
            )}
        </div>
    );
}
