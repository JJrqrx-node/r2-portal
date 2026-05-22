// Account login / import. Two modes:
//   - Import: enter account name + password to derive keys locally,
//     verify they match an on-chain authority, encrypt + persist.
//   - Unlock: if an account is already stored locally, just enter password.
// Keys never leave the browser. No password is ever sent over the network.

import {useState} from "react";
import {useWallet} from "../hooks/useWallet";

export function LoginPanel() {
    const {
        session,
        storedAccounts,
        importAccount,
        unlock,
        lock,
        forgetAccount
    } = useWallet();

    const [mode, setMode] = useState<"unlock" | "import">("unlock");
    const [name, setName] = useState("");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    // Pre-select stored account when available.
    const hasStored = storedAccounts.length > 0;
    const effectiveMode = hasStored ? mode : "import";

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
            </div>
        );
    }

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setErr(null);
        setBusy(true);
        try {
            if (effectiveMode === "import") {
                await importAccount(name.trim(), password);
            } else {
                await unlock(name.trim(), password);
            }
            setPassword("");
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
                    Wallet
                </div>
                {hasStored && (
                    <div className="flex gap-1 text-[10px] font-mono">
                        <button
                            onClick={() => setMode("unlock")}
                            className={
                                "px-2 py-0.5 rounded " +
                                (effectiveMode === "unlock"
                                    ? "bg-accent-primary/20 text-accent-primary"
                                    : "text-text-muted hover:text-text-primary")
                            }
                        >
                            Unlock
                        </button>
                        <button
                            onClick={() => setMode("import")}
                            className={
                                "px-2 py-0.5 rounded " +
                                (effectiveMode === "import"
                                    ? "bg-accent-primary/20 text-accent-primary"
                                    : "text-text-muted hover:text-text-primary")
                            }
                        >
                            Import
                        </button>
                    </div>
                )}
            </div>

            <form onSubmit={submit} className="space-y-2">
                {effectiveMode === "unlock" && hasStored ? (
                    <select
                        value={name}
                        onChange={e => setName(e.target.value)}
                        className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary focus:outline-none focus:border-accent-primary"
                    >
                        <option value="">— select stored account —</option>
                        {storedAccounts.map(a => (
                            <option key={a.name} value={a.name}>
                                {a.name}
                            </option>
                        ))}
                    </select>
                ) : (
                    <input
                        autoComplete="username"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="account name"
                        className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                    />
                )}
                <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="password"
                    className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                />
                <button
                    type="submit"
                    disabled={busy || !name || !password}
                    className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-amber-400"
                >
                    {busy
                        ? "Working…"
                        : effectiveMode === "import"
                          ? "Import account"
                          : "Unlock"}
                </button>
                {err && (
                    <div className="text-accent-ask text-xs font-mono">{err}</div>
                )}
                <div className="text-text-muted text-[10px] leading-relaxed pt-1">
                    Keys are derived locally with PBKDF2 + AES-GCM (250k iterations)
                    and stored encrypted in this browser only. Your password is
                    never transmitted anywhere.
                </div>
            </form>

            {hasStored && effectiveMode === "unlock" && (
                <div className="mt-3 pt-3 border-t border-bg-border">
                    <div className="text-text-muted text-[10px] uppercase tracking-wider mb-1">
                        Stored
                    </div>
                    <ul className="space-y-1">
                        {storedAccounts.map(a => (
                            <li
                                key={a.name}
                                className="flex items-center justify-between text-xs font-mono"
                            >
                                <span className="text-text-secondary">
                                    {a.name}
                                </span>
                                <button
                                    onClick={() => forgetAccount(a.name)}
                                    className="text-text-muted hover:text-accent-ask text-[10px]"
                                >
                                    forget
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}
