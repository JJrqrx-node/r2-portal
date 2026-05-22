// In-browser wallet. Stores AES-GCM-encrypted private keys in IndexedDB.
// The unlock flow holds plaintext keys only in memory, never on disk.
//
// Key derivation: name + role + password → seed → secp256k1 private key
// (the same scheme used by the upstream bitshares-ui Login class).
// We use the SDK's PrivateKey + Aes to stay byte-for-byte compatible.

import {PrivateKey} from "@r-squared/rsquared-js";
import {sha256} from "./hash";

export type KeyRole = "active" | "owner" | "memo";

export interface StoredAccount {
    name: string;
    accountId: string | null;
    // base58 WIF or hex pubkey strings, just for display / lookup
    pubkeys: Record<KeyRole, string>;
    // encrypted private keys (base64 ciphertext + base64 iv + base64 salt)
    encrypted: {
        salt: string;
        iv: string;
        // base64 of AES-GCM ciphertext of JSON `{active: wif, owner: wif, memo: wif}`
        ciphertext: string;
    };
}

const DB_NAME = "rqrx-portal";
const STORE = "accounts";

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) {
                db.createObjectStore(STORE, {keyPath: "name"});
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function tx<T>(
    mode: IDBTransactionMode,
    fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
    return openDb().then(
        db =>
            new Promise<T>((resolve, reject) => {
                const t = db.transaction(STORE, mode);
                const s = t.objectStore(STORE);
                const req = fn(s);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            })
    );
}

export async function listAccounts(): Promise<StoredAccount[]> {
    const result = await tx<StoredAccount[]>("readonly", s => s.getAll());
    return result || [];
}

export async function getStoredAccount(
    name: string
): Promise<StoredAccount | null> {
    const r = await tx<StoredAccount | undefined>("readonly", s => s.get(name));
    return r ?? null;
}

export async function saveAccount(acc: StoredAccount): Promise<void> {
    await tx<IDBValidKey>("readwrite", s => s.put(acc));
}

export async function deleteAccount(name: string): Promise<void> {
    await tx<undefined>("readwrite", s => s.delete(name));
}

// --- Key derivation -------------------------------------------------------

// bitshares-ui Login scheme: PrivateKey.fromSeed(`${name}${role}${password}`)
export function deriveKeys(
    name: string,
    password: string
): Record<KeyRole, {wif: string; pub: string}> {
    const roles: KeyRole[] = ["active", "owner", "memo"];
    const out = {} as Record<KeyRole, {wif: string; pub: string}>;
    for (const role of roles) {
        const seed = `${name}${role}${password}`;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pk: any = PrivateKey.fromSeed(seed);
        const wif: string = pk.toWif();
        const pub: string = pk.toPublicKey().toPublicKeyString();
        out[role] = {wif, pub};
    }
    return out;
}

// --- Encryption -----------------------------------------------------------

function randBytes(n: number): Uint8Array {
    const b = new Uint8Array(n);
    crypto.getRandomValues(b);
    return b;
}

function b64(u8: Uint8Array): string {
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

async function deriveAesKey(
    password: string,
    salt: Uint8Array
): Promise<CryptoKey> {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
        "raw",
        enc.encode(password),
        "PBKDF2",
        false,
        ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
        {
            name: "PBKDF2",
            salt: salt as unknown as BufferSource,
            iterations: 250_000,
            hash: "SHA-256"
        },
        baseKey,
        {name: "AES-GCM", length: 256},
        false,
        ["encrypt", "decrypt"]
    );
}

export async function encryptKeys(
    wifs: Record<KeyRole, string>,
    password: string
): Promise<{salt: string; iv: string; ciphertext: string}> {
    const salt = randBytes(16);
    const iv = randBytes(12);
    const key = await deriveAesKey(password, salt);
    const plain = new TextEncoder().encode(JSON.stringify(wifs));
    const ct = new Uint8Array(
        await crypto.subtle.encrypt(
            {name: "AES-GCM", iv: iv as unknown as BufferSource},
            key,
            plain
        )
    );
    return {salt: b64(salt), iv: b64(iv), ciphertext: b64(ct)};
}

export async function decryptKeys(
    encrypted: StoredAccount["encrypted"],
    password: string
): Promise<Record<KeyRole, string>> {
    const salt = fromB64(encrypted.salt);
    const iv = fromB64(encrypted.iv);
    const ct = fromB64(encrypted.ciphertext);
    const key = await deriveAesKey(password, salt);
    let plain: ArrayBuffer;
    try {
        plain = await crypto.subtle.decrypt(
            {name: "AES-GCM", iv: iv as unknown as BufferSource},
            key,
            ct as unknown as BufferSource
        );
    } catch {
        throw new Error("Wrong password");
    }
    return JSON.parse(new TextDecoder().decode(plain));
}

// --- In-memory unlock state ----------------------------------------------

interface UnlockedSession {
    name: string;
    accountId: string;
    pubkeys: Record<KeyRole, string>;
    privKeys: Record<KeyRole, string>; // WIF strings
}

let session: UnlockedSession | null = null;
const listeners = new Set<() => void>();

export function getSession(): UnlockedSession | null {
    return session;
}

export function onSessionChange(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
}

function emit() {
    listeners.forEach(l => l());
}

export async function unlock(name: string, password: string): Promise<void> {
    const stored = await getStoredAccount(name);
    if (!stored) throw new Error("Account not found locally");
    const privKeys = await decryptKeys(stored.encrypted, password);
    session = {
        name,
        accountId: stored.accountId || "",
        pubkeys: stored.pubkeys,
        privKeys: privKeys as Record<KeyRole, string>
    };
    emit();
}

export function lock(): void {
    session = null;
    emit();
}

// Touch sha256 to keep the import meaningful and re-exported.
export {sha256};
