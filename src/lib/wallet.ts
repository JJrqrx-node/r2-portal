// In-browser wallet. Three import paths, all BitShares/R-Squared compatible:
//   1. name + password (Login scheme): derives active/owner/memo from
//      `${name}${role}${password}` via PrivateKey.fromSeed.
//   2. brain key: normalized phrase + sequence (default 0) →
//      PrivateKey.fromBuffer(sha256(sha512(bk + " " + seq))).
//   3. .bin wallet backup file + password: the canonical R-Squared backup.
//      Format = [33-byte onetime pubkey][AES-encrypted lzma JSON]. The JSON
//      contains encrypted_brainkey + encryption_key; we recover the
//      brainkey, then derive keys via the brain-key path.
//
// All recovered WIFs are then re-encrypted under the user's password with
// PBKDF2(250k) + AES-GCM and stored in IndexedDB. Plaintext only lives in
// memory while the wallet is unlocked.

import {Aes, PrivateKey, PublicKey, key as keyUtils} from "@r-squared/rsquared-js";
import {sha256} from "./hash";
import {getAccount, RQRX_CHAIN_ID} from "./chain";

// lzma is loaded lazily — the browser bundle assigns to self.LZMA_WORKER at
// module-eval time, which throws if loaded eagerly under Rolldown ESM. We
// pre-shim the global and dynamically import only when a .bin file is being
// decoded.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadLzma(): Promise<any> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g: any = globalThis as any;
    if (!g.LZMA_WORKER) g.LZMA_WORKER = {};
    if (!g.LZMA) g.LZMA = g.LZMA || undefined;
    // @ts-ignore - no types for this internal path
    const mod = await import("lzma/src/lzma-d-min.js");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m: any = mod;
    return m.default || m.LZMA || g.LZMA || g.LZMA_WORKER || m;
}

export type KeyRole = "active" | "owner" | "memo";

export interface StoredAccount {
    name: string;
    accountId: string | null;
    pubkeys: Record<KeyRole, string>;
    encrypted: {
        salt: string;
        iv: string;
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

// --- Key derivation paths -------------------------------------------------

// Path 1: name+password. bitshares-ui Login scheme.
export function deriveKeysFromLogin(
    name: string,
    password: string
): Record<KeyRole, {wif: string; pub: string}> {
    const roles: KeyRole[] = ["active", "owner", "memo"];
    const out = {} as Record<KeyRole, {wif: string; pub: string}>;
    for (const role of roles) {
        const seed = `${name}${role}${password}`;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pk: any = PrivateKey.fromSeed(seed);
        out[role] = {
            wif: pk.toWif(),
            pub: pk.toPublicKey().toPublicKeyString()
        };
    }
    return out;
}

// Path 2: brain key. Returns active/owner/memo by re-deriving from the
// same brain key at sequences {0, 1, 2}. (R-Squared portal historically
// uses sequence 0 = owner-line root and brainkey_sequence increments for
// each fresh active key; we accept that the user gives us a brainkey that
// can recover at *some* sequence and try the common case here.)
//
// To stay flexible we also try a small range of sequences against the chain
// when verifying — see resolveAccountForKeys.
export function deriveKeysFromBrainKey(
    brainkey: string,
    sequence = 0
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<KeyRole, {wif: string; pub: string}> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const utils: any = keyUtils;
    const normalize = utils.normalize_brainKey || utils.normalize_brainkey;
    const norm = typeof normalize === "function" ? normalize(brainkey) : brainkey.trim();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const active: any = utils.get_brainPrivateKey(norm, sequence);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const owner: any = utils.get_brainPrivateKey(norm, sequence + 1);
    // For memo we reuse active (matches upstream default).
    return {
        active: {
            wif: active.toWif(),
            pub: active.toPublicKey().toPublicKeyString()
        },
        owner: {
            wif: owner.toWif(),
            pub: owner.toPublicKey().toPublicKeyString()
        },
        memo: {
            wif: active.toWif(),
            pub: active.toPublicKey().toPublicKeyString()
        }
    };
}

// Path 3: .bin wallet backup + password.
// Returns the brainkey plus the encryption_key/encrypted_brainkey for
// debugging. The caller should then call deriveKeysFromBrainKey to get WIFs.
export interface BackupRecovery {
    brainkey: string;
    walletObject: {
        public_name?: string;
        chain_id?: string;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        [k: string]: any;
    };
}

export async function recoverFromBinFile(
    binBytes: Uint8Array,
    password: string
): Promise<BackupRecovery> {
    if (binBytes.length < 34) throw new Error("Backup file is too small");

    // Convert to a Node-Buffer-like view that the SDK utilities accept.
    // The SDK was authored against the Browserify Buffer global; vite's
    // nodePolyfills shims this with the `buffer` package which has `from`.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Buf: any = (globalThis as any).Buffer;
    if (!Buf) throw new Error("Buffer polyfill missing (build issue)");
    const buf = Buf.from(binBytes);

    let onetimePub;
    try {
        onetimePub = PublicKey.fromBuffer(buf.slice(0, 33));
    } catch {
        throw new Error("Backup header invalid — not a valid .bin file");
    }
    const ct = buf.slice(33);

    // password → password_private (matches BackupActions.decryptWalletBackup)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const passwordPriv: any = PrivateKey.fromSeed(password);

    let lzmaBytes: Uint8Array;
    try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const A: any = Aes;
        lzmaBytes = A.decrypt_with_checksum(passwordPriv, onetimePub, null, ct);
    } catch {
        throw new Error("Wrong password for this .bin file");
    }

    const lzmaModule = await loadLzma();
    const walletJson = await new Promise<string>((resolve, reject) => {
        try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const lz: any = lzmaModule;
            const decompress = lz.decompress || (lz.default && lz.default.decompress) || (lz.LZMA && lz.LZMA.decompress);
            if (!decompress) {
                reject(new Error("lzma module missing decompress"));
                return;
            }
            decompress(lzmaBytes, (result: string | Error, err?: Error) => {
                if (err || result instanceof Error) {
                    reject(err || (result as Error));
                    return;
                }
                resolve(result as string);
            });
        } catch (e) {
            reject(e);
        }
    });

    let walletObject: BackupRecovery["walletObject"];
    try {
        walletObject = JSON.parse(walletJson);
    } catch {
        throw new Error("Backup contents are not valid wallet JSON");
    }

    // chain_id sanity (warn only — some older backups omit it).
    if (
        walletObject.chain_id &&
        walletObject.chain_id !== RQRX_CHAIN_ID
    ) {
        // Don't throw — user may be importing an old / cross-chain backup.
        console.warn(
            "Backup chain_id mismatch:",
            walletObject.chain_id,
            "vs",
            RQRX_CHAIN_ID
        );
    }

    // Recover the brainkey using the same recipe as WalletDb.validatePassword:
    //   encryption_buffer = Aes.fromSeed(password).decrypt(encryption_key)
    //   aes_private       = Aes.fromSeed(encryption_buffer)
    //   brainkey_plain    = aes_private.decryptHexToText(encrypted_brainkey)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const A2: any = Aes;
    if (!walletObject.encryption_key) {
        throw new Error("Backup missing encryption_key");
    }
    if (!walletObject.encrypted_brainkey) {
        throw new Error("Backup missing encrypted_brainkey");
    }
    const passwordAes = A2.fromSeed(password);
    let encBuf: unknown;
    try {
        encBuf = passwordAes.decryptHex(walletObject.encryption_key);
    } catch {
        throw new Error("Wrong password (encryption_key did not decrypt)");
    }
    const aesPriv = A2.fromSeed(encBuf);
    let brainkey: string;
    try {
        brainkey = aesPriv.decryptHexToText(walletObject.encrypted_brainkey);
    } catch {
        throw new Error("Wrong password (brainkey did not decrypt)");
    }
    if (!brainkey || brainkey.trim() === "") {
        throw new Error("Decrypted brainkey was empty");
    }
    return {brainkey, walletObject};
}

// --- Account discovery -----------------------------------------------------

// Given a set of derived pubkeys, find a chain account whose active/owner
// authority references at least one of them. Used to pin the account name
// when we don't already know it (brain key + .bin paths).
//
// We try the canonical 1.2.x account lookup by *iterating* a small number of
// brainkey sequences and known-account-name candidates. For simplicity here
// we only verify against a user-supplied name; if not supplied, the caller
// asks the user for the account name explicitly.
export async function verifyKeysMatchAccount(
    accountName: string,
    pubkeys: string[]
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{id: string; account: any} | null> {
    const acc = await getAccount(accountName);
    if (!acc) return null;
    const onchain = new Set<string>();
    for (const auth of [acc.active, acc.owner] as Array<{
        key_auths: [string, number][];
    }>) {
        if (!auth) continue;
        for (const [pk] of auth.key_auths) onchain.add(pk);
    }
    const match = pubkeys.some(p => onchain.has(p));
    if (!match) return null;
    return {id: acc.id, account: acc};
}

// --- Local-encryption helpers ---------------------------------------------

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
    privKeys: Record<KeyRole, string>;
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

export {sha256};
