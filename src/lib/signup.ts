// Account creation via the R-Squared faucet.
//
// Flow:
//   1. Generate a fresh 16-word brain key in the browser (SDK-provided
//      suggest_brain_key over the 49,744-word dictionary).
//   2. Derive owner/active/memo public keys from the brain key at
//      sequence 0.
//   3. POST {name, owner_key, active_key, memo_key, recaptcha token}
//      to https://reg.rsquared.digital/api/accounts. The faucet account
//      pays the on-chain registration fee.
//   4. Poll the chain (via getAccount) until the new account appears.
//   5. Hand the brain key + downloadable .txt back to the caller.
//
// The brain key never touches our servers and is never persisted by
// the portal. The user is solely responsible for saving it.

import {key as keyUtils} from "@r-squared/rsquared-js";
import dictionary from "./dictionary_en.json";
import {getAccount} from "./chain";

export const FAUCET_URL = "https://reg.rsquared.digital/api/accounts";
export const RECAPTCHA_SITE_KEY = "6LfPEjQqAAAAAMiW_7Dl4ZfGCVyMeIe5MIWME2FD";

// --- Account name validation ----------------------------------------------

// R-Squared / BitShares cheap name rules:
//   - 3..63 characters
//   - lowercase letters, digits, dashes only
//   - must start with a letter
//   - cannot start or end with a dash, no double dashes
//   - to be "cheap" (faucet-payable), must contain at least one of:
//       a dash, a digit, or no consecutive vowels (in practice: a digit
//       or a dash makes it cheap).
//   - reCAPTCHA-gated faucet only registers cheap names.
export function validateAccountName(name: string): string | null {
    if (!name) return "Account name is required";
    if (name.length < 3) return "Account name must be at least 3 characters";
    if (name.length > 63) return "Account name must be at most 63 characters";
    if (!/^[a-z]/.test(name)) return "Account name must start with a letter";
    if (!/^[a-z0-9-]+$/.test(name)) {
        return "Lowercase letters, digits, and dashes only";
    }
    if (name.endsWith("-")) return "Account name cannot end with a dash";
    if (name.includes("--")) return "Account name cannot contain two dashes in a row";
    // Premium-name heuristic: must have a digit or a dash to qualify for
    // the public faucet. Pure-letter names are "premium" and rejected.
    if (!/[0-9-]/.test(name)) {
        return "Account name must contain a dash or a digit (premium names are not free)";
    }
    return null;
}

// --- Brain-key generation -------------------------------------------------

export function generateBrainKey(): string {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const utils: any = keyUtils;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dict: any = dictionary;
    return utils.suggest_brain_key(dict.en);
}

export interface DerivedKeys {
    brainkey: string;
    owner: {wif: string; pub: string};
    active: {wif: string; pub: string};
    memo: {wif: string; pub: string};
}

export function deriveFromBrainKey(brainkey: string): DerivedKeys {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const utils: any = keyUtils;
    const normalize = utils.normalize_brainKey || utils.normalize_brainkey;
    const norm =
        typeof normalize === "function" ? normalize(brainkey) : brainkey.trim();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const owner: any = utils.get_brainPrivateKey(norm, 0);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const active: any = utils.get_brainPrivateKey(norm, 0);
    return {
        brainkey: norm,
        owner: {
            wif: owner.toWif(),
            pub: owner.toPublicKey().toPublicKeyString()
        },
        active: {
            wif: active.toWif(),
            pub: active.toPublicKey().toPublicKeyString()
        },
        memo: {
            wif: active.toWif(),
            pub: active.toPublicKey().toPublicKeyString()
        }
    };
}

// --- Faucet client --------------------------------------------------------

export interface FaucetResult {
    ok: boolean;
    error?: string;
}

export async function callFaucet(
    accountName: string,
    keys: DerivedKeys,
    recaptchaToken: string
): Promise<FaucetResult> {
    if (!recaptchaToken) {
        return {ok: false, error: "reCAPTCHA token is missing"};
    }
    const body = {
        account: {
            name: accountName,
            owner_key: keys.owner.pub,
            active_key: keys.active.pub,
            memo_key: keys.memo.pub,
            refcode: null,
            referrer: null,
            token: recaptchaToken
        }
    };
    let res: Response;
    try {
        res = await fetch(FAUCET_URL, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(body)
        });
    } catch (e) {
        return {
            ok: false,
            error:
                "Could not reach faucet: " +
                (e instanceof Error ? e.message : String(e))
        };
    }
    if (res.ok) return {ok: true};
    let msg = `Faucet returned HTTP ${res.status}`;
    try {
        const data = await res.json();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const m = (data as any).message;
        if (m) msg = Array.isArray(m) ? m.join("; ") : String(m);
    } catch {
        // ignore
    }
    return {ok: false, error: msg};
}

// Poll until the new account appears on chain.
export async function waitForAccount(
    name: string,
    timeoutMs = 30_000
): Promise<boolean> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const acc = await getAccount(name);
            if (acc && acc.id) return true;
        } catch {
            // ignore
        }
        await new Promise(r => setTimeout(r, 1500));
    }
    return false;
}

// --- Backup .txt builder --------------------------------------------------

export function buildBackupText(
    accountName: string,
    keys: DerivedKeys
): string {
    const lines = [
        "R-Squared (RQRX) wallet backup",
        "Generated by Eternal Capitol Portal",
        "==============================================",
        "",
        "Account name: " + accountName,
        "",
        "BRAIN KEY (master secret — keep offline):",
        keys.brainkey,
        "",
        "Public keys:",
        "  owner  " + keys.owner.pub,
        "  active " + keys.active.pub,
        "  memo   " + keys.memo.pub,
        "",
        "WIF private keys (do not share):",
        "  owner  " + keys.owner.wif,
        "  active " + keys.active.wif,
        "  memo   " + keys.memo.wif,
        "",
        "Notes:",
        " - The brain key is the master secret. From it, anyone can derive",
        "   all of your private keys and sign transactions on your behalf.",
        " - The Eternal Capitol Portal does NOT store any of this. If you",
        "   lose this file AND forget the brain key, your account is gone.",
        " - You can recover this account in any R-Squared compatible wallet",
        "   (including https://wallet.rsquared.digital) using only the",
        "   brain key.",
        ""
    ];
    return lines.join("\n");
}

export function downloadText(filename: string, text: string): void {
    const blob = new Blob([text], {type: "text/plain;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 1000);
}
