// Account login / import. Four tabs:
//   - Unlock:   re-enter password to decrypt a locally-stored account
//   - Password: name + password (Login scheme)
//   - Brain key: account name + brain key + local password
//   - File:     .bin backup + bin password + account name + local password
//
// Keys are derived in-browser. The "local password" is what we'll use to
// re-encrypt the recovered WIFs in IndexedDB. We default the local password
// to the same thing the user typed (so unlocks feel like a single password)
// unless they explicitly type something different.

import {useState, useRef} from "react";
import {useWallet} from "../hooks/useWallet";

type Tab = "unlock" | "password" | "brainkey" | "file";

export function LoginPanel() {
    const {
        session,
        storedAccounts,
        importByPassword,
        importByBrainKey,
        importByBackupFile,
        unlock,
        lock,
        forgetAccount
    } = useWallet();

    const hasStored = storedAccounts.length > 0;
    const [tab, setTab] = useState<Tab>(hasStored ? "unlock" : "password");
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
            </div>
        );
    }

    const tabs: {key: Tab; label: string; show: boolean}[] = [
        {key: "unlock", label: "Unlock", show: hasStored},
        {key: "password", label: "Password", show: true},
        {key: "brainkey", label: "Brain key", show: true},
        {key: "file", label: ".bin file", show: true}
    ];
    const visibleTabs = tabs.filter(t => t.show);
    const effectiveTab = visibleTabs.find(t => t.key === tab) ? tab : "password";

    const wrap = async (fn: () => Promise<void>) => {
        setErr(null);
        setBusy(true);
        try {
            await fn();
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
            </div>

            <div className="flex flex-wrap gap-1 mb-3 text-[10px] font-mono">
                {visibleTabs.map(t => (
                    <button
                        key={t.key}
                        onClick={() => {
                            setTab(t.key);
                            setErr(null);
                        }}
                        className={
                            "px-2 py-0.5 rounded " +
                            (effectiveTab === t.key
                                ? "bg-accent-primary/20 text-accent-primary"
                                : "text-text-muted hover:text-text-primary")
                        }
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            {effectiveTab === "unlock" && (
                <UnlockForm
                    storedAccounts={storedAccounts}
                    onSubmit={(name, pw) => wrap(() => unlock(name, pw))}
                    busy={busy}
                />
            )}
            {effectiveTab === "password" && (
                <PasswordImportForm
                    onSubmit={(name, pw) => wrap(() => importByPassword(name, pw))}
                    busy={busy}
                />
            )}
            {effectiveTab === "brainkey" && (
                <BrainKeyImportForm
                    onSubmit={(name, bk, lp) =>
                        wrap(() => importByBrainKey(name, bk, lp))
                    }
                    busy={busy}
                />
            )}
            {effectiveTab === "file" && (
                <FileImportForm
                    onSubmit={(name, bin, bp, lp) =>
                        wrap(() => importByBackupFile(name, bin, bp, lp))
                    }
                    busy={busy}
                />
            )}

            {err && (
                <div className="text-accent-ask text-xs font-mono mt-2 break-words">
                    {err}
                </div>
            )}
            <div className="text-text-muted text-[10px] leading-relaxed pt-3 mt-3 border-t border-bg-border">
                Keys are derived in this browser, encrypted with PBKDF2-AES-GCM,
                and stored locally only. Your password is never transmitted.
            </div>

            {hasStored && (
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

// --- sub-forms ---------------------------------------------------------

function UnlockForm({
    storedAccounts,
    onSubmit,
    busy
}: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    storedAccounts: any[];
    onSubmit: (name: string, password: string) => void;
    busy: boolean;
}) {
    const [name, setName] = useState(storedAccounts[0]?.name || "");
    const [password, setPassword] = useState("");
    return (
        <form
            onSubmit={e => {
                e.preventDefault();
                onSubmit(name, password);
            }}
            className="space-y-2"
        >
            <select
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary focus:outline-none focus:border-accent-primary"
            >
                {storedAccounts.map(a => (
                    <option key={a.name} value={a.name}>
                        {a.name}
                    </option>
                ))}
            </select>
            <Pw value={password} onChange={setPassword} placeholder="local password" />
            <Submit busy={busy} label="Unlock" disabled={!name || !password} />
        </form>
    );
}

function PasswordImportForm({
    onSubmit,
    busy
}: {
    onSubmit: (name: string, password: string) => void;
    busy: boolean;
}) {
    const [name, setName] = useState("");
    const [password, setPassword] = useState("");
    return (
        <form
            onSubmit={e => {
                e.preventDefault();
                onSubmit(name.trim(), password);
            }}
            className="space-y-2"
        >
            <input
                autoComplete="username"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="account name"
                className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
            />
            <Pw value={password} onChange={setPassword} placeholder="password" />
            <Submit
                busy={busy}
                label="Import account"
                disabled={!name || !password}
            />
        </form>
    );
}

function BrainKeyImportForm({
    onSubmit,
    busy
}: {
    onSubmit: (name: string, brainkey: string, localPassword: string) => void;
    busy: boolean;
}) {
    const [name, setName] = useState("");
    const [brainkey, setBrainkey] = useState("");
    const [pw, setPw] = useState("");
    return (
        <form
            onSubmit={e => {
                e.preventDefault();
                onSubmit(name.trim(), brainkey, pw);
            }}
            className="space-y-2"
        >
            <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="account name"
                className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
            />
            <textarea
                value={brainkey}
                onChange={e => setBrainkey(e.target.value)}
                placeholder="brain key (16 words separated by spaces)"
                rows={3}
                className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
            />
            <Pw
                value={pw}
                onChange={setPw}
                placeholder="local password (used to lock this browser)"
            />
            <Submit
                busy={busy}
                label="Import via brain key"
                disabled={!name || !brainkey || !pw}
            />
        </form>
    );
}

function FileImportForm({
    onSubmit,
    busy
}: {
    onSubmit: (
        name: string,
        bin: Uint8Array,
        binPassword: string,
        localPassword: string
    ) => void;
    busy: boolean;
}) {
    const [name, setName] = useState("");
    const [bin, setBin] = useState<Uint8Array | null>(null);
    const [binName, setBinName] = useState<string>("");
    const [binPw, setBinPw] = useState("");
    const [localPw, setLocalPw] = useState("");
    const fileRef = useRef<HTMLInputElement | null>(null);

    const onFile = async (file: File) => {
        const buf = new Uint8Array(await file.arrayBuffer());
        setBin(buf);
        setBinName(file.name);
        // Best-effort: derive account name from filename (e.g. "alice.bin").
        if (!name) {
            const guess = file.name.replace(/\.bin$/i, "").trim();
            if (guess) setName(guess);
        }
    };

    return (
        <form
            onSubmit={e => {
                e.preventDefault();
                if (!bin) return;
                // If user only typed one password, use it for both.
                onSubmit(name.trim(), bin, binPw, localPw || binPw);
            }}
            className="space-y-2"
        >
            <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="account name"
                className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
            />
            <div
                className="border border-dashed border-bg-border rounded px-3 py-3 text-center hover:border-accent-primary/60 cursor-pointer transition"
                onClick={() => fileRef.current?.click()}
                onDrop={e => {
                    e.preventDefault();
                    const f = e.dataTransfer.files[0];
                    if (f) onFile(f);
                }}
                onDragOver={e => e.preventDefault()}
            >
                <input
                    ref={fileRef}
                    type="file"
                    accept=".bin"
                    className="hidden"
                    onChange={e => {
                        const f = e.target.files?.[0];
                        if (f) onFile(f);
                    }}
                />
                {bin ? (
                    <div className="text-xs font-mono text-text-primary">
                        <span className="text-accent-primary">✓</span> {binName}{" "}
                        <span className="text-text-muted">({bin.length} bytes)</span>
                    </div>
                ) : (
                    <div className="text-xs text-text-muted">
                        Drop .bin backup here or click to choose
                    </div>
                )}
            </div>
            <Pw
                value={binPw}
                onChange={setBinPw}
                placeholder="backup password (used to encrypt the .bin)"
            />
            <Pw
                value={localPw}
                onChange={setLocalPw}
                placeholder="local password (optional — defaults to backup pw)"
            />
            <Submit
                busy={busy}
                label="Restore from backup"
                disabled={!bin || !name || !binPw}
            />
        </form>
    );
}

function Pw({
    value,
    onChange,
    placeholder
}: {
    value: string;
    onChange: (v: string) => void;
    placeholder: string;
}) {
    return (
        <input
            type="password"
            autoComplete="current-password"
            value={value}
            onChange={e => onChange(e.target.value)}
            placeholder={placeholder}
            className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
        />
    );
}

function Submit({
    busy,
    label,
    disabled
}: {
    busy: boolean;
    label: string;
    disabled: boolean;
}) {
    return (
        <button
            type="submit"
            disabled={busy || disabled}
            className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-amber-400"
        >
            {busy ? "Working…" : label}
        </button>
    );
}
