// Create a new R-Squared account via the public faucet.
//
// Steps for the user:
//   1. Type a desired account name.
//   2. Solve the reCAPTCHA puzzle.
//   3. Click "Generate wallet" — we generate a fresh brain key, derive
//      keys, and submit to the faucet.
//   4. Once the chain confirms the account, we show the brain key,
//      offer a .txt download, and require the user to tick
//      "I have saved my brain key" before we let them in.

import {useEffect, useRef, useState} from "react";
import {
    buildBackupText,
    callFaucet,
    deriveFromBrainKey,
    downloadText,
    generateBrainKey,
    validateAccountName,
    waitForAccount,
    type DerivedKeys
} from "../lib/signup";
import {renderRecaptcha, type RecaptchaWidget} from "../lib/recaptcha";
import {unlockWithBrainKey} from "../lib/wallet";

type Step = "form" | "creating" | "reveal";

interface CreatedWallet {
    name: string;
    keys: DerivedKeys;
}

interface SignupPanelProps {
    onDone: () => void;
}

export function SignupPanel({onDone}: SignupPanelProps) {
    const [step, setStep] = useState<Step>("form");
    const [name, setName] = useState("");
    const [nameError, setNameError] = useState<string | null>(null);
    const [recaptchaToken, setRecaptchaToken] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [progress, setProgress] = useState<string>("");
    const [wallet, setWallet] = useState<CreatedWallet | null>(null);
    const [saved, setSaved] = useState(false);
    const [unlocking, setUnlocking] = useState(false);

    const captchaRef = useRef<HTMLDivElement | null>(null);
    const widgetRef = useRef<RecaptchaWidget | null>(null);

    // Mount the reCAPTCHA widget on the form step.
    useEffect(() => {
        if (step !== "form") return;
        if (!captchaRef.current) return;
        if (widgetRef.current) return; // already rendered
        let cancelled = false;
        renderRecaptcha(
            captchaRef.current,
            token => {
                if (!cancelled) setRecaptchaToken(token);
            },
            () => {
                if (!cancelled) setRecaptchaToken(null);
            }
        )
            .then(w => {
                if (cancelled) return;
                widgetRef.current = w;
            })
            .catch(e => {
                if (!cancelled) setErr(e instanceof Error ? e.message : "captcha failed");
            });
        return () => {
            cancelled = true;
        };
    }, [step]);

    const onNameChange = (v: string) => {
        const lc = v.toLowerCase();
        setName(lc);
        if (!lc) {
            setNameError(null);
        } else {
            setNameError(validateAccountName(lc));
        }
    };

    const create = async () => {
        setErr(null);
        const nameErr = validateAccountName(name);
        if (nameErr) {
            setNameError(nameErr);
            return;
        }
        if (!recaptchaToken) {
            setErr("Please complete the reCAPTCHA first");
            return;
        }
        setBusy(true);
        setStep("creating");
        try {
            setProgress("Generating brain key…");
            const brainkey = generateBrainKey();
            const keys = deriveFromBrainKey(brainkey);

            setProgress("Submitting to the R-Squared faucet…");
            const result = await callFaucet(name, keys, recaptchaToken);
            if (!result.ok) {
                throw new Error(result.error || "Faucet rejected the request");
            }

            setProgress("Waiting for the chain to confirm your account…");
            const confirmed = await waitForAccount(name, 45_000);
            if (!confirmed) {
                throw new Error(
                    "Faucet accepted the request but the account did not appear on chain. Try refreshing in a minute."
                );
            }

            setWallet({name, keys});
            setStep("reveal");
        } catch (e) {
            setErr(e instanceof Error ? e.message : String(e));
            setStep("form");
            // The recaptcha token is single-use — reset the widget so the
            // user can solve it again.
            setRecaptchaToken(null);
            try {
                widgetRef.current?.reset();
            } catch {
                // ignore
            }
        } finally {
            setBusy(false);
            setProgress("");
        }
    };

    const handleDownload = () => {
        if (!wallet) return;
        const text = buildBackupText(wallet.name, wallet.keys);
        downloadText(`rqrx-wallet-${wallet.name}.txt`, text);
    };

    const finish = async () => {
        if (!wallet) return;
        setUnlocking(true);
        setErr(null);
        try {
            await unlockWithBrainKey(wallet.name, wallet.keys.brainkey);
            // Wipe brain key from local state on success.
            setWallet(null);
            onDone();
        } catch (e) {
            setErr(e instanceof Error ? e.message : "Could not sign in");
        } finally {
            setUnlocking(false);
        }
    };

    // --- reveal step ---
    if (step === "reveal" && wallet) {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-primary font-semibold text-sm mb-2">
                    Save your brain key
                </div>
                <div className="text-xs text-text-secondary mb-3">
                    Account{" "}
                    <span className="font-mono text-accent-primary">
                        {wallet.name}
                    </span>{" "}
                    is live on chain. Below is the only thing that proves you
                    own it. The Eternal Capitol Portal does not keep a copy.
                </div>

                <div className="bg-bg-base border border-bg-border rounded p-3 mb-3">
                    <div className="text-[10px] uppercase tracking-wider text-text-muted mb-1">
                        Brain key
                    </div>
                    <div className="font-mono text-xs text-text-primary break-words leading-relaxed">
                        {wallet.keys.brainkey}
                    </div>
                </div>

                <div className="flex gap-2 mb-3">
                    <button
                        onClick={handleDownload}
                        className="flex-1 bg-bg-base border border-bg-border hover:border-accent-primary/60 text-text-primary text-xs py-1.5 rounded"
                    >
                        Download .txt backup
                    </button>
                    <button
                        onClick={() => {
                            navigator.clipboard.writeText(wallet.keys.brainkey);
                        }}
                        className="flex-1 bg-bg-base border border-bg-border hover:border-accent-primary/60 text-text-primary text-xs py-1.5 rounded"
                    >
                        Copy brain key
                    </button>
                </div>

                <label className="flex items-start gap-2 text-xs text-text-secondary mb-3 cursor-pointer">
                    <input
                        type="checkbox"
                        checked={saved}
                        onChange={e => setSaved(e.target.checked)}
                        className="mt-0.5"
                    />
                    <span>
                        I have written down or saved my brain key. I understand
                        that if I lose it, my account and all its RQRX cannot
                        be recovered.
                    </span>
                </label>

                <button
                    disabled={!saved || unlocking}
                    onClick={finish}
                    className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-amber-400"
                >
                    {unlocking ? "Signing in…" : "Continue to wallet"}
                </button>

                {err && (
                    <div className="text-accent-ask text-xs font-mono mt-2 break-words">
                        {err}
                    </div>
                )}
            </div>
        );
    }

    // --- creating step ---
    if (step === "creating") {
        return (
            <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
                <div className="text-text-primary font-semibold text-sm mb-3">
                    Creating your wallet
                </div>
                <div className="text-xs text-text-secondary mb-2">{progress}</div>
                <div className="h-1 bg-bg-base rounded overflow-hidden">
                    <div className="h-full bg-accent-primary animate-pulse w-1/2" />
                </div>
            </div>
        );
    }

    // --- form step ---
    return (
        <div className="bg-bg-panel border border-bg-border rounded-lg p-4">
            <div className="text-text-primary font-semibold text-sm mb-3">
                Create a new wallet
            </div>

            <div className="space-y-2">
                <div>
                    <input
                        autoComplete="off"
                        spellCheck={false}
                        value={name}
                        onChange={e => onNameChange(e.target.value)}
                        placeholder="account name (e.g. josh-rqrx-1)"
                        className="w-full bg-bg-base border border-bg-border rounded px-2 py-1.5 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary"
                    />
                    {nameError && (
                        <div className="text-accent-ask text-[10px] font-mono mt-1">
                            {nameError}
                        </div>
                    )}
                    {!nameError && name && (
                        <div className="text-text-muted text-[10px] mt-1">
                            Looks good. This name will be public on chain.
                        </div>
                    )}
                </div>

                <div className="flex justify-center pt-1">
                    <div ref={captchaRef} />
                </div>

                <button
                    disabled={busy || !name || !!nameError || !recaptchaToken}
                    onClick={create}
                    className="w-full bg-accent-primary text-bg-base font-semibold py-1.5 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-amber-400"
                >
                    {busy ? "Working…" : "Generate wallet"}
                </button>
            </div>

            {err && (
                <div className="text-accent-ask text-xs font-mono mt-2 break-words">
                    {err}
                </div>
            )}

            <div className="text-text-muted text-[10px] leading-relaxed pt-3 mt-3 border-t border-bg-border space-y-1">
                <div>
                    A fresh 16-word brain key is generated inside your browser.
                    The R-Squared faucet pays the on-chain registration fee.
                </div>
                <div>
                    Brain keys are never sent to us, never stored, and never
                    logged. If you lose your brain key, the account is
                    unrecoverable.
                </div>
            </div>
        </div>
    );
}
