// Encrypted wallet persistence using WebCrypto.
//
// Design:
//   - User chooses a passphrase the first time they sign in / create a wallet.
//   - We derive a 256-bit AES key from the passphrase via PBKDF2-SHA256,
//     310,000 iterations (OWASP 2023 recommendation), and a per-wallet random
//     16-byte salt.
//   - We encrypt the brain key + account name with AES-GCM (random 12-byte IV).
//   - We store the ciphertext + salt + iv + version in localStorage.
//   - On reload, the user enters their passphrase; we decrypt and re-unlock
//     the in-memory session.
//
// Threat model:
//   - localStorage is per-origin; only code running on this domain can read
//     the ciphertext.
//   - Without the passphrase, the ciphertext is useless (AES-GCM 256, PBKDF2
//     310k rounds; brute force is infeasible for a strong passphrase).
//   - We never store derived private keys or plain brain key. Only the brain
//     key is encrypted — derivation happens fresh on every unlock so we always
//     get the same active/owner/memo set.
//   - "Sign out" wipes the localStorage entry. "Lock" just wipes memory but
//     leaves the encrypted blob so the user can come back with their
//     passphrase.

const STORAGE_KEY = "rqrx-portal:encrypted-wallet:v1";
const PBKDF2_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BITS = 256;

export interface StoredWalletBlob {
    v: 1;
    name: string; // account name (plaintext — needed before decrypt to display)
    salt: string; // base64
    iv: string; // base64
    ciphertext: string; // base64 — encrypts the brain key
}

// --- helpers ---------------------------------------------------------------

function toB64(buf: ArrayBuffer | Uint8Array): string {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
}

function fromB64(s: string): Uint8Array {
    const bin = atob(s);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
}

async function deriveKey(
    passphrase: string,
    salt: Uint8Array
): Promise<CryptoKey> {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
        "raw",
        enc.encode(passphrase),
        "PBKDF2",
        false,
        ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
        {
            name: "PBKDF2",
            salt: salt as BufferSource,
            iterations: PBKDF2_ITERATIONS,
            hash: "SHA-256"
        },
        baseKey,
        {name: "AES-GCM", length: KEY_BITS},
        false,
        ["encrypt", "decrypt"]
    );
}

// --- public API ------------------------------------------------------------

export function hasStoredWallet(): boolean {
    try {
        return !!localStorage.getItem(STORAGE_KEY);
    } catch {
        return false;
    }
}

export function getStoredWalletName(): string | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const blob = JSON.parse(raw) as StoredWalletBlob;
        return blob.name || null;
    } catch {
        return null;
    }
}

export function clearStoredWallet(): void {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {
        // ignore
    }
}

export async function encryptAndStore(
    accountName: string,
    brainkey: string,
    passphrase: string
): Promise<void> {
    if (!passphrase || passphrase.length < 8) {
        throw new Error("Passphrase must be at least 8 characters");
    }
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const key = await deriveKey(passphrase, salt);
    const enc = new TextEncoder();
    const ct = await crypto.subtle.encrypt(
        {name: "AES-GCM", iv: iv as BufferSource},
        key,
        enc.encode(brainkey)
    );
    const blob: StoredWalletBlob = {
        v: 1,
        name: accountName,
        salt: toB64(salt),
        iv: toB64(iv),
        ciphertext: toB64(ct)
    };
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
    } catch (e) {
        throw new Error(
            "Could not save encrypted wallet to local storage: " +
                (e instanceof Error ? e.message : String(e))
        );
    }
}

export async function decryptStored(
    passphrase: string
): Promise<{name: string; brainkey: string}> {
    const raw = (() => {
        try {
            return localStorage.getItem(STORAGE_KEY);
        } catch {
            return null;
        }
    })();
    if (!raw) throw new Error("No saved wallet on this device");
    let blob: StoredWalletBlob;
    try {
        blob = JSON.parse(raw) as StoredWalletBlob;
    } catch {
        throw new Error("Saved wallet is corrupted");
    }
    if (blob.v !== 1) {
        throw new Error(`Unsupported saved-wallet version: ${blob.v}`);
    }
    const salt = fromB64(blob.salt);
    const iv = fromB64(blob.iv);
    const ct = fromB64(blob.ciphertext);
    const key = await deriveKey(passphrase, salt);
    let plain: ArrayBuffer;
    try {
        plain = await crypto.subtle.decrypt(
            {name: "AES-GCM", iv: iv as BufferSource},
            key,
            ct as BufferSource
        );
    } catch {
        throw new Error("Wrong passphrase");
    }
    const dec = new TextDecoder();
    const brainkey = dec.decode(plain);
    return {name: blob.name, brainkey};
}
