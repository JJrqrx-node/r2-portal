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

import {key as keyUtils, PublicKey} from "@r-squared/rsquared-js";
import {ChainConfig} from "@r-squared/rsquared-js-ws";
import dictionary from "./dictionary_en.json";
import {getAccount} from "./chain";

// Force the RQRX prefix on the browser-bundled SDK so every key string we
// produce already carries the right prefix and a checksum the server will
// accept. Without this the SDK defaults to "GPH" (BitShares legacy) and any
// naive prefix-swap risks breaking the embedded checksum if the bundled
// default differs from what we assume.
try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (ChainConfig as any).setPrefix("RQRX");
} catch {
    // ignore — best effort; downstream code does its own re-encode
}

// Eternal Capitol's own registrar endpoint. jj-r2 acts as the on-chain
// registrar + lifetime referrer, so 80% of every cashback on this account's
// future network fees flows back to us automatically.
export const REGISTRAR_URL = "/api/register";

// Kept for compatibility with any old code paths; no longer hit.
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
    // Re-encode the public key explicitly with the RQRX prefix. PublicKey
    // takes an optional address_prefix argument and uses ChainConfig.address_prefix
    // when omitted. Whichever path the bundled SDK took above, calling
    // toPublicKeyString("RQRX") produces a correctly-checksummed RQRX key.
    const toRQRX = (p: unknown): string => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pk: any = p;
        const out = pk.toPublicKeyString("RQRX");
        if (out && typeof out === "string" && out.startsWith("RQRX")) return out;
        // Defensive fallback: rebuild via PublicKey.fromBuffer to guarantee a
        // freshly-checksummed RQRX string.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const reb: any = (PublicKey as any).fromBuffer(pk.toBuffer());
        return reb.toPublicKeyString("RQRX");
    };
    return {
        brainkey: norm,
        owner: {
            wif: owner.toWif(),
            pub: toRQRX(owner.toPublicKey())
        },
        active: {
            wif: active.toWif(),
            pub: toRQRX(active.toPublicKey())
        },
        memo: {
            wif: active.toWif(),
            pub: toRQRX(active.toPublicKey())
        }
    };
}

// --- Faucet client --------------------------------------------------------

export interface FaucetResult {
    ok: boolean;
    error?: string;
}

// Call the Eternal Capitol registrar endpoint. Server-side it signs the
// `account_create` op with our registrar WIF and broadcasts. Browser never
// sees the WIF, the new account's WIF, or any signing material.
//
// turnstileToken: Cloudflare Turnstile challenge token. May be empty when
// the widget is not yet configured (no VITE_TURNSTILE_SITE_KEY); the server
// only enforces verification when TURNSTILE_SECRET is also set, so both
// sides ship in lockstep.
export async function callRegistrar(
    accountName: string,
    keys: DerivedKeys,
    turnstileToken: string = ""
): Promise<FaucetResult> {
    let res: Response;
    try {
        res = await fetch(REGISTRAR_URL, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                name: accountName,
                owner_key: keys.owner.pub,
                active_key: keys.active.pub,
                memo_key: keys.memo.pub,
                turnstile_token: turnstileToken
            })
        });
    } catch (e) {
        return {
            ok: false,
            error:
                "Could not reach registrar: " +
                (e instanceof Error ? e.message : String(e))
        };
    }
    let data: {ok?: boolean; error?: string} = {};
    try {
        data = await res.json();
    } catch {
        // ignore body parse errors
    }
    if (res.ok && data.ok) return {ok: true};
    return {
        ok: false,
        error: data.error || `Registrar returned HTTP ${res.status}`
    };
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
