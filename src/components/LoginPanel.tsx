// Brain-key login + faucet signup + encrypted persistence.
//
// Three modes:
//   1. SIGNED IN  — show account info, Lock button, Sign out button.
//   2. RETURNING  — a stored encrypted wallet exists on this device:
//                   prompt for passphrase, plus "use a different wallet".
//   3. FRESH      — no stored wallet: show "Sign in" / "Create wallet" tabs
//                   with an optional "remember this wallet" passphrase field.

import {useState} from "react";
import {useWallet} from "../hooks/useWallet";
import {MultipleAccountsForBrainKey} from "../lib/wallet";
import {SignupPanel} from "./SignupPanel";

type Tab = "signin" | "create" | "extension";

const R2_WALLET_DOWNLOAD_URL = "https://r2-wallet-download.vercel.app";

export function LoginPanel() {
    const {
        session,
        storedWalletName,
        extensionAvailable,
        loginWithBrainKey,
        loginWithBrainKeyNoName,
        loginWithPassphrase,
        loginWithExtension,
        lock,
        signOut
    } = useWallet();

    // --- 1. Signed in -----------------------------------------------------
    if (session) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="flex items-center justify-between mb-2">
                    <div className="text-text-primary font-semibold text-sm">
                        Wallet
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                        <button
                            onClick={lock}
                            className="text-text-muted hover:text-accent-primary"
                            title="Wipe in-memory keys. Encrypted backup stays on this device."
                        >
                            Lock
                        </button>
                        <button
                            onClick={() => {
                                if (
                                    confirm(
                                        "Sign out and remove the encrypted wallet from this device? You'll need your brain key to come back."
                                    )
                                ) {
                                    signOut();
                                }
                            }}
                            className="text-text-muted hover:text-accent-ask"
                            title="Wipe in-memory keys AND the encrypted backup."
                        >
                            Sign out
                        </button>
                    </div>
                </div>
                <div className="text-text-secondary text-xs">Signed in as</div>
                <div className="text-accent-primary font-mono text-base mt-0.5">
                    {session.name}
                </div>
                <div className="text-text-muted text-[10px] font-mono mt-1">
                    {session.accountId || "—"}
                </div>
                <div className="mt-2">
                    <span
                        className={
                            "inline-block text-[9px] font-mono px-1.5 py-0.5 rounded border " +
                            (session.source === "extension"
                                ? "border-accent-primary text-accent-primary"
                                : "border-bg-border text-text-muted")
                        }
                        title={
                            session.source === "extension"
                                ? "Signed in via the R2 Wallet browser extension. Keys stay in the extension."
                                : "Signed in with brain key. Keys are held in this tab's memory only."
                        }
                    >
                        {session.source === "extension"
                            ? "R2 WALLET EXTENSION"
                            : "BRAIN KEY"}
                    </span>
                </div>
                <div className="text-text-muted text-[10px] leading-relaxed pt-3 mt-3 border-t border-bg-border">
                    {session.source === "extension"
                        ? "Connected to the R2 Wallet extension. Your keys never leave the extension. Trading and bridge signing via extension are coming — sign in with a brain key to trade today."
                        : storedWalletName
                          ? "Encrypted backup saved on this device. Reload-safe — re-enter your passphrase to unlock next time."
                          : "Session is in memory only. Closing this tab will sign you out."}
                </div>
            </div>
        );
    }

    // --- 2. Returning user with stored encrypted wallet -------------------
    if (storedWalletName) {
        return <ReturningPanel name={storedWalletName} unlock={loginWithPassphrase} signOut={signOut} />;
    }

    // --- 3. Fresh device --------------------------------------------------
    return (
        <FreshPanel
            loginWithBrainKey={loginWithBrainKey}
            loginWithBrainKeyNoName={loginWithBrainKeyNoName}
            loginWithExtension={loginWithExtension}
            extensionAvailable={extensionAvailable}
        />
    );
}

// =====================================================================
// Returning user — passphrase-only unlock
// =====================================================================

function ReturningPanel({
    name,
    unlock,
    signOut
}: {
    name: string;
    unlock: (passphrase: string) => Promise<void>;
    signOut: () => void;
}) {
    const [passphrase, setPassphrase] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setErr(null);
        setBusy(true);
        try {
            await unlock(passphrase);
            setPassphrase("");
        } catch (e) {
            setErr(e instanceof Error ? e.message : "failed");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
            <div className="text-text-primary font-semibold text-sm mb-1">
                Welcome back
            </div>
            <div className="text-text-secondary text-xs mb-3">
                Unlock{" "}
                <span className="font-mono text-accent-primary">{name}</span>{" "}
                with your passphrase.
            </div>

            <form onSubmit={submit} className="space-y-2">
                <input
                    type="password"
                    autoComplete="current-password"
                    spellCheck={false}
                    value={passphrase}
                    onChange={e => setPassphrase(e.target.value)}
                    placeholder="passphrase"
                    className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                    autoFocus
                />
                <button
                    type="submit"
                    disabled={busy || passphrase.length < 1}
                    className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-emerald-400"
                >
                    {busy ? "Unlocking…" : "Unlock"}
                </button>
            </form>

            {err && (
                <div className="text-accent-ask text-xs font-mono mt-2 break-words">
                    {err}
                </div>
            )}

            <div className="border-t border-bg-border mt-3 pt-3">
                <button
                    onClick={() => {
                        if (
                            confirm(
                                "Forget this wallet and start over? The encrypted backup on this device will be deleted. You'll need your brain key to come back."
                            )
                        ) {
                            signOut();
                        }
                    }}
                    className="text-text-muted hover:text-accent-ask text-[11px]"
                >
                    Use a different wallet (deletes saved backup)
                </button>
            </div>
        </div>
    );
}

// =====================================================================
// Fresh device — sign in with brain key, or create wallet
// =====================================================================

function FreshPanel({
    loginWithBrainKey,
    loginWithBrainKeyNoName,
    loginWithExtension,
    extensionAvailable
}: {
    loginWithBrainKey: (
        accountName: string,
        brainkey: string,
        persistWithPassphrase?: string
    ) => Promise<void>;
    loginWithBrainKeyNoName: (
        brainkey: string,
        persistWithPassphrase?: string
    ) => Promise<void>;
    loginWithExtension: () => Promise<void>;
    extensionAvailable: boolean;
}) {
    const [tab, setTab] = useState<Tab>("create");
    const [brainkey, setBrainkey] = useState("");
    const [remember, setRemember] = useState(true);
    const [passphrase, setPassphrase] = useState("");
    const [passphrase2, setPassphrase2] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [extBusy, setExtBusy] = useState(false);
    const [extErr, setExtErr] = useState<string | null>(null);
    // When the brain key is authorized on multiple accounts, surface a picker
    // instead of guessing.
    const [accountChoices, setAccountChoices] = useState<
        Array<{id: string; name: string}> | null
    >(null);

    const connectExtension = async () => {
        setExtErr(null);
        setExtBusy(true);
        try {
            await loginWithExtension();
        } catch (e) {
            setExtErr(e instanceof Error ? e.message : "connection failed");
        } finally {
            setExtBusy(false);
        }
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setErr(null);
        setAccountChoices(null);

        if (remember) {
            if (passphrase.length < 8) {
                setErr("Passphrase must be at least 8 characters");
                return;
            }
            if (passphrase !== passphrase2) {
                setErr("Passphrases do not match");
                return;
            }
        }

        setBusy(true);
        try {
            await loginWithBrainKeyNoName(
                brainkey,
                remember ? passphrase : undefined
            );
            setBrainkey("");
            setPassphrase("");
            setPassphrase2("");
        } catch (e) {
            if (e instanceof MultipleAccountsForBrainKey) {
                setAccountChoices(e.accounts);
            } else {
                setErr(e instanceof Error ? e.message : "failed");
            }
        } finally {
            setBusy(false);
        }
    };

    const pickAccount = async (chosenName: string) => {
        setErr(null);
        setBusy(true);
        try {
            await loginWithBrainKey(
                chosenName,
                brainkey,
                remember ? passphrase : undefined
            );
            setBrainkey("");
            setPassphrase("");
            setPassphrase2("");
            setAccountChoices(null);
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

            <div className="flex flex-wrap gap-1 mb-3 text-[10px] font-mono">
                {(
                    [
                        {key: "create", label: "Create wallet"},
                        {key: "signin", label: "Sign in with brain key"},
                        {key: "extension", label: "Connect R2 Wallet"}
                    ] as {key: Tab; label: string}[]
                ).map(t => (
                    <button
                        key={t.key}
                        onClick={() => {
                            setTab(t.key);
                            setErr(null);
                            setExtErr(null);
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
                        <textarea
                            autoComplete="off"
                            spellCheck={false}
                            value={brainkey}
                            onChange={e => setBrainkey(e.target.value)}
                            placeholder="brain key — 16 words separated by spaces"
                            rows={4}
                            className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                            autoFocus
                        />

                        <label className="flex items-start gap-2 text-[11px] text-text-secondary cursor-pointer select-none pt-1">
                            <input
                                type="checkbox"
                                checked={remember}
                                onChange={e => setRemember(e.target.checked)}
                                className="mt-0.5"
                            />
                            <span>
                                Remember this wallet on this device (encrypted
                                with a passphrase you choose)
                            </span>
                        </label>

                        {remember && (
                            <>
                                <input
                                    type="password"
                                    autoComplete="new-password"
                                    value={passphrase}
                                    onChange={e => setPassphrase(e.target.value)}
                                    placeholder="passphrase (min 8 chars)"
                                    className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                                />
                                <input
                                    type="password"
                                    autoComplete="new-password"
                                    value={passphrase2}
                                    onChange={e =>
                                        setPassphrase2(e.target.value)
                                    }
                                    placeholder="confirm passphrase"
                                    className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                                />
                            </>
                        )}

                        <button
                            type="submit"
                            disabled={busy || !brainkey}
                            className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-emerald-400"
                        >
                            {busy ? "Verifying on chain…" : "Sign in"}
                        </button>
                    </form>

                    {accountChoices && accountChoices.length > 0 && (
                        <div className="mt-3 border border-bg-border rounded p-2 bg-bg-base">
                            <div className="text-text-secondary text-[11px] mb-2">
                                This brain key is authorized on multiple
                                accounts. Pick one to sign in.
                            </div>
                            <div className="space-y-1">
                                {accountChoices.map(a => (
                                    <button
                                        key={a.id}
                                        type="button"
                                        disabled={busy}
                                        onClick={() => pickAccount(a.name)}
                                        className="w-full text-left px-2 py-1.5 rounded text-xs font-mono text-text-primary hover:bg-accent-primary/10 hover:text-accent-primary disabled:opacity-50 disabled:cursor-not-allowed flex justify-between items-center"
                                    >
                                        <span>{a.name}</span>
                                        <span className="text-text-muted text-[10px]">
                                            {a.id}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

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
                            If you choose to remember, your brain key is
                            encrypted in your browser with PBKDF2 + AES-GCM
                            using your passphrase. We never see your brain key
                            or passphrase.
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

            {tab === "extension" && (
                <div className="space-y-3">
                    <div className="text-text-secondary text-xs leading-relaxed">
                        Sign in with the R2 Wallet browser extension. Your
                        keys stay inside the extension — r2dex.io never sees
                        your brain key or private keys.
                    </div>

                    {extensionAvailable ? (
                        <>
                            <button
                                type="button"
                                onClick={connectExtension}
                                disabled={extBusy}
                                className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-emerald-400"
                            >
                                {extBusy
                                    ? "Waiting for extension…"
                                    : "Connect R2 Wallet"}
                            </button>
                            {extErr && (
                                <div className="text-accent-ask text-xs font-mono break-words">
                                    {extErr}
                                </div>
                            )}
                            <div className="text-text-muted text-[10px] leading-relaxed pt-2 border-t border-bg-border space-y-1">
                                <div>
                                    Phase 1: read-only sign-in. View balances,
                                    open orders, and history.
                                </div>
                                <div>
                                    Trading and bridge signing through the
                                    extension are coming soon. For now, sign
                                    in with a brain key to place orders.
                                </div>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="bg-bg-base border border-bg-border rounded p-3 text-xs text-text-secondary leading-relaxed">
                                R2 Wallet extension not detected in this
                                browser. Install it to connect with one click
                                instead of pasting your brain key.
                            </div>
                            <a
                                href={R2_WALLET_DOWNLOAD_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block w-full text-center bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm hover:bg-emerald-400"
                            >
                                Install R2 Wallet
                            </a>
                            <div className="text-text-muted text-[10px] leading-relaxed pt-2 border-t border-bg-border">
                                After installing, reload this page and your
                                Connect R2 Wallet button will appear here.
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
