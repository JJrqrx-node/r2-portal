// Bridge job persistence.
//
// A "bridge job" is one full ETH<->RQETH operation. It's a long-running
// state machine and must survive page reloads / tab close (the secret must
// not be lost, otherwise the user's funds are stuck for the duration of the
// timelock). We persist jobs in localStorage as ENCRYPTED blobs, where the
// encryption key is derived from the same wallet passphrase the user
// already uses for their R-Squared wallet (PBKDF2 + AES-GCM, identical to
// walletStorage.ts).
//
// We deliberately use localStorage and not IndexedDB to mirror walletStorage's
// guarantees and keep the persistence model identical.

const STORAGE_KEY = "rqrx-portal:bridge-jobs:v1";
const PBKDF2_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BITS = 256;

export type BridgeDirection = "deposit" | "withdraw";

export type BridgePhase =
    // Common
    | "created"
    // Deposit (ETH -> RQETH)
    | "deposit:secret_saved"
    | "deposit:ees_submitted"
    | "deposit:eth_htlc_pending"
    | "deposit:eth_htlc_confirming"
    | "deposit:eth_htlc_confirmed"
    | "deposit:rsq_htlc_waiting"
    | "deposit:rsq_htlc_ready"
    | "deposit:rsq_redeem_pending"
    | "deposit:complete"
    // Withdraw (RQETH -> ETH)
    | "withdraw:secret_saved"
    | "withdraw:rsq_htlc_pending"
    | "withdraw:rsq_htlc_confirmed"
    | "withdraw:ees_submitted"
    | "withdraw:eth_htlc_waiting"
    | "withdraw:eth_htlc_ready"
    | "withdraw:eth_withdraw_pending"
    | "withdraw:complete"
    // Failure / refund
    | "expired_refund_available"
    | "refunded"
    | "error";

export interface BridgeJobPublic {
    id: string;
    direction: BridgeDirection;
    phase: BridgePhase;
    createdAt: number;     // unix ms
    updatedAt: number;
    rsquaredAccount: string;
    amountEth: string;     // human ETH amount
    ethAddress: string;
    hashlockHex: string;   // hex, no 0x
    timelockUnix: number;  // absolute unix seconds
    ethTxHash?: string;
    ethContractId?: string;     // bytes32 from LogHTLCNew
    rsqHtlcId?: string;         // 1.16.x
    rsqRedeemTxId?: string;
    /** EES sessionId returned by POST /deposit or POST /withdraw. Required
     *  for all subsequent status polls; without it we cannot ask EES about
     *  the request's progress. */
    eesSessionId?: string;
    errorMessage?: string;
}

/** Sensitive part \u2014 encrypted at rest. */
export interface BridgeJobSecret {
    preimageHex: string; // 64 hex chars, 32 bytes
}

export interface StoredJobsBlob {
    v: 1;
    salt: string; // base64
    iv: string;   // base64
    // Encrypted payload: JSON.stringify({jobs: BridgeJobPublic[], secrets: Record<jobId, BridgeJobSecret>})
    ciphertext: string;
}

// --- crypto helpers (same shape as walletStorage.ts) ----------------------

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

// --- in-memory cache ------------------------------------------------------

interface UnlockedState {
    jobs: BridgeJobPublic[];
    secrets: Record<string, BridgeJobSecret>;
    salt: Uint8Array;
    // Key material used for PBKDF2 — in practice the user's active WIF, which
    // is already in memory after wallet unlock. Using it here means no second
    // passphrase prompt for the user.
    keyMaterial: string;
}

let unlocked: UnlockedState | null = null;
const listeners = new Set<() => void>();

function notify() {
    listeners.forEach((l) => {
        try {
            l();
        } catch {
            // ignore
        }
    });
}

export function onJobsChange(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
}

export function isUnlocked(): boolean {
    return unlocked !== null;
}

export function lockJobs(): void {
    unlocked = null;
    notify();
}

export function hasStoredJobs(): boolean {
    try {
        return !!localStorage.getItem(STORAGE_KEY);
    } catch {
        return false;
    }
}

// --- unlock / load --------------------------------------------------------

/** Unlock bridge jobs. `keyMaterial` should be the user's active WIF (or any
 * stable high-entropy secret tied to the wallet — we derive a PBKDF2 key from
 * it and use that to decrypt the stored blob). If the WIF changes (different
 * wallet logged in) the previous blob becomes unreadable and we start fresh
 * — there's no way for one account to read another's bridge jobs anyway.
 */
export async function unlockJobs(keyMaterial: string): Promise<void> {
    let raw: string | null = null;
    try {
        raw = localStorage.getItem(STORAGE_KEY);
    } catch {
        raw = null;
    }
    if (!raw) {
        // No saved jobs yet — initialize fresh with a new salt.
        const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        unlocked = {jobs: [], secrets: {}, salt, keyMaterial};
        await persist();
        notify();
        return;
    }
    let blob: StoredJobsBlob;
    try {
        blob = JSON.parse(raw) as StoredJobsBlob;
    } catch {
        // Corrupted — nuke and start fresh.
        const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        unlocked = {jobs: [], secrets: {}, salt, keyMaterial};
        await persist();
        notify();
        return;
    }
    if (blob.v !== 1) {
        throw new Error(`Unsupported bridge jobs version: ${blob.v}`);
    }
    const salt = fromB64(blob.salt);
    const iv = fromB64(blob.iv);
    const ct = fromB64(blob.ciphertext);
    const key = await deriveKey(keyMaterial, salt);
    let plain: ArrayBuffer;
    try {
        plain = await crypto.subtle.decrypt(
            {name: "AES-GCM", iv: iv as BufferSource},
            key,
            ct as BufferSource
        );
    } catch {
        // Different wallet active when the blob was written. Treat as a fresh
        // store — the old data is unrecoverable from this session, which is
        // correct (only the original wallet's WIF can read its own jobs).
        const salt2 = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
        unlocked = {jobs: [], secrets: {}, salt: salt2, keyMaterial};
        await persist();
        notify();
        return;
    }
    const dec = new TextDecoder();
    const text = dec.decode(plain);
    const data = JSON.parse(text) as {
        jobs: BridgeJobPublic[];
        secrets: Record<string, BridgeJobSecret>;
    };
    unlocked = {
        jobs: data.jobs || [],
        secrets: data.secrets || {},
        salt,
        keyMaterial
    };
    notify();
}

// --- write ----------------------------------------------------------------

async function persist(): Promise<void> {
    if (!unlocked) throw new Error("Bridge jobs are locked");
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const key = await deriveKey(unlocked.keyMaterial, unlocked.salt);
    const enc = new TextEncoder();
    const payload = JSON.stringify({
        jobs: unlocked.jobs,
        secrets: unlocked.secrets
    });
    const ct = await crypto.subtle.encrypt(
        {name: "AES-GCM", iv: iv as BufferSource},
        key,
        enc.encode(payload)
    );
    const blob: StoredJobsBlob = {
        v: 1,
        salt: toB64(unlocked.salt),
        iv: toB64(iv),
        ciphertext: toB64(ct)
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
}

// --- CRUD -----------------------------------------------------------------

export function listJobs(): BridgeJobPublic[] {
    if (!unlocked) return [];
    return [...unlocked.jobs].sort((a, b) => b.createdAt - a.createdAt);
}

export function getJob(id: string): BridgeJobPublic | null {
    if (!unlocked) return null;
    return unlocked.jobs.find((j) => j.id === id) ?? null;
}

export function getJobSecret(id: string): BridgeJobSecret | null {
    if (!unlocked) return null;
    return unlocked.secrets[id] ?? null;
}

export async function addJob(
    job: BridgeJobPublic,
    secret: BridgeJobSecret
): Promise<void> {
    if (!unlocked) throw new Error("Bridge jobs are locked");
    unlocked.jobs.push(job);
    unlocked.secrets[job.id] = secret;
    await persist();
    notify();
}

export async function updateJob(
    id: string,
    patch: Partial<BridgeJobPublic>
): Promise<void> {
    if (!unlocked) throw new Error("Bridge jobs are locked");
    const idx = unlocked.jobs.findIndex((j) => j.id === id);
    if (idx < 0) throw new Error("Job not found");
    unlocked.jobs[idx] = {
        ...unlocked.jobs[idx],
        ...patch,
        updatedAt: Date.now()
    };
    await persist();
    notify();
}

export async function removeJob(id: string): Promise<void> {
    if (!unlocked) throw new Error("Bridge jobs are locked");
    unlocked.jobs = unlocked.jobs.filter((j) => j.id !== id);
    delete unlocked.secrets[id];
    await persist();
    notify();
}

// --- ids ------------------------------------------------------------------

export function newJobId(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    let s = "";
    for (let i = 0; i < bytes.length; i++) {
        s += bytes[i].toString(16).padStart(2, "0");
    }
    return s;
}
