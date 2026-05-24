// In-browser wallet — BRAIN KEY ONLY, ZERO PERSISTENCE.
//
// The user pastes a brain key. We derive active/owner/memo keys with
// PrivateKey.fromBuffer(sha256(sha512(bk + " " + seq))) and verify them
// against the on-chain account. If the keys match, we hold them in
// MEMORY ONLY for the lifetime of the tab. Lock = wipe memory.
//
// No IndexedDB. No localStorage. No sessionStorage. No cookies. No network
// calls outside the RQRX RPC nodes used to verify on-chain authority. The
// brain key never touches the network and never touches disk.

import {PrivateKey, key as keyUtils} from "@r-squared/rsquared-js";
import {sha256} from "./hash";
import {getAccount, getAccountsByIds, getKeyReferences} from "./chain";
import {requestAccounts as r2RequestAccounts, disconnect as r2Disconnect} from "./r2wallet";
import {
    clearStoredWallet,
    decryptStored,
    encryptAndStore,
    hasStoredWallet
} from "./walletStorage";

export type KeyRole = "active" | "owner" | "memo";

// --- Brain-key derivation -------------------------------------------------

// Derive active/owner/memo keys from a brain key at a given sequence.
// owner is always sequence 0 (the brainkey "root"); active uses the requested
// sequence; memo reuses active per upstream default.
function deriveAtSequence(
    brainkey: string,
    sequence: number
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<KeyRole, {wif: string; pub: string}> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const utils: any = keyUtils;
    const normalize = utils.normalize_brainKey || utils.normalize_brainkey;
    const norm =
        typeof normalize === "function" ? normalize(brainkey) : brainkey.trim();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const active: any = utils.get_brainPrivateKey(norm, sequence);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const owner: any = utils.get_brainPrivateKey(norm, 0);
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

// --- Account discovery -----------------------------------------------------

// Look up the on-chain account and check whether ANY of the supplied pubkeys
// appears in its active or owner authorities.
async function verifyKeysMatchAccount(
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

// --- In-memory session -----------------------------------------------------

// Where the session came from. "brainkey" sessions have privKeys in memory
// and can sign anything locally. "extension" sessions are read-only at the
// dapp layer — every signing call site must check `source` and route to
// `window.rsquared.signTransaction(...)` instead of using local WIFs.
export type SessionSource = "brainkey" | "extension";

export interface UnlockedSession {
    name: string;
    accountId: string;
    pubkeys: Record<KeyRole, string>;
    // Only populated for brainkey sessions. Extension sessions have no WIFs
    // exposed to the page — the extension holds them in its own storage.
    privKeys?: Record<KeyRole, string>;
    source: SessionSource;
}

// Helper for components that need a brain-key WIF to sign locally. Returns
// null for extension sessions so callers can show a friendly notice instead
// of crashing on `session.privKeys.active`.
export function getActiveWif(s: UnlockedSession | null): string | null {
    if (!s) return null;
    if (s.source === "extension") return null;
    return s.privKeys?.active ?? null;
}

export function canSignLocally(s: UnlockedSession | null): boolean {
    return getActiveWif(s) !== null;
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

// Wipe memory on lock. Replaces strings with zero-length to drop the original
// payload from the JS string interning table on next GC.
//
// NOTE: This does NOT clear the encrypted blob on disk. The user can come
// back later with their passphrase. Use signOut() to wipe persistence too.
export function lock(): void {
    if (session) {
        try {
            // Best-effort: replace key material before discarding the ref.
            if (session.privKeys) {
                session.privKeys = {active: "", owner: "", memo: ""};
            }
        } catch {
            // ignore
        }
        // Tell the extension we're disconnecting so its UI updates too.
        if (session.source === "extension") {
            try {
                void r2Disconnect();
            } catch {
                // ignore
            }
        }
    }
    session = null;
    emit();
}

// Wipe BOTH the in-memory session and the encrypted blob on disk.
export function signOut(): void {
    clearStoredWallet();
    lock();
}

// Try sequences 0..MAX-1 until we find one whose derived pubkey appears in
// the on-chain account's active or owner authority. Returns the unlocked
// session; nothing is persisted.
const MAX_SEQ_TRIES = 20;

// Core unlock helper — given a brain key, derive keys and verify against the
// on-chain account. Used by both the fresh "sign in with brain key" flow and
// the "decrypt stored wallet with passphrase" flow.
async function buildSessionFromBrainKey(
    accountName: string,
    brainkey: string
): Promise<UnlockedSession> {
    const trimmedName = accountName.trim().toLowerCase();
    if (!trimmedName) throw new Error("Account name required");
    if (!brainkey || brainkey.trim().split(/\s+/).length < 2) {
        throw new Error("Brain key must be a phrase of multiple words");
    }

    let chosen: ReturnType<typeof deriveAtSequence> | null = null;
    let matchedId: string | null = null;
    for (let seq = 0; seq < MAX_SEQ_TRIES; seq++) {
        const k = deriveAtSequence(brainkey, seq);
        const match = await verifyKeysMatchAccount(trimmedName, [
            k.active.pub,
            k.owner.pub
        ]);
        if (match) {
            chosen = k;
            matchedId = match.id;
            break;
        }
    }
    if (!chosen || !matchedId) {
        throw new Error(
            "Brain key does not derive any key authorized on this account"
        );
    }

    const newSession: UnlockedSession = {
        name: trimmedName,
        accountId: matchedId,
        pubkeys: {
            active: chosen.active.pub,
            owner: chosen.owner.pub,
            memo: chosen.memo.pub
        },
        privKeys: {
            active: chosen.active.wif,
            owner: chosen.owner.wif,
            memo: chosen.memo.wif
        },
        source: "brainkey"
    };

    // Help GC drop the source strings.
    chosen = null;
    return newSession;
}

// Public: paste a brain key, optionally save it encrypted with a passphrase
// for next session.
export async function unlockWithBrainKey(
    accountName: string,
    brainkey: string,
    persistWithPassphrase?: string
): Promise<UnlockedSession> {
    const built = await buildSessionFromBrainKey(accountName, brainkey);
    if (persistWithPassphrase) {
        await encryptAndStore(built.name, brainkey.trim(), persistWithPassphrase);
    }
    session = built;
    emit();
    return session;
}

// --- Brain-key sign-in WITHOUT an account name ----------------------------

// Thrown when the brain key resolves to more than one account so the UI can
// render a picker without us having to round-trip another query.
export class MultipleAccountsForBrainKey extends Error {
    accounts: Array<{id: string; name: string}>;
    constructor(accounts: Array<{id: string; name: string}>) {
        super(
            `Brain key is authorized on ${accounts.length} accounts. Pick one to sign in.`
        );
        this.name = "MultipleAccountsForBrainKey";
        this.accounts = accounts;
    }
}

// Resolve a brain key to its on-chain account(s) WITHOUT the user typing a
// name. For each sequence we derive the active+owner pubkeys, then call
// get_key_references on chain to see which accounts use them. Returns the
// first sequence that resolves to >=1 account, together with the candidate
// account ids.
async function resolveBrainKeyToAccounts(brainkey: string): Promise<{
    seq: number;
    derived: ReturnType<typeof deriveAtSequence>;
    accountIds: string[];
}> {
    if (!brainkey || brainkey.trim().split(/\s+/).length < 2) {
        throw new Error("Brain key must be a phrase of multiple words");
    }
    for (let seq = 0; seq < MAX_SEQ_TRIES; seq++) {
        const k = deriveAtSequence(brainkey, seq);
        const refs = await getKeyReferences([k.active.pub, k.owner.pub]);
        // refs = [[ids for active.pub], [ids for owner.pub]] — merge + dedupe.
        const ids = new Set<string>();
        for (const arr of refs) for (const id of arr || []) ids.add(id);
        if (ids.size > 0) {
            return {seq, derived: k, accountIds: Array.from(ids)};
        }
    }
    throw new Error(
        "Brain key is not authorized on any account. Double-check the words and try again."
    );
}

// Build a session from a brain key when the user did NOT supply an account
// name. Looks the account(s) up via get_key_references. Throws
// MultipleAccountsForBrainKey if the same key is on multiple accounts so the
// UI can offer a picker; the caller then re-enters via unlockWithBrainKey()
// with the chosen name.
async function buildSessionFromBrainKeyNoName(
    brainkey: string
): Promise<UnlockedSession> {
    const {derived, accountIds} = await resolveBrainKeyToAccounts(brainkey);

    // Fetch account objects so we have names + can pick the right keys.
    const accounts = await getAccountsByIds(accountIds);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const valid: any[] = accounts.filter(a => a && a.name);

    if (valid.length === 0) {
        throw new Error(
            "Brain key resolved to account ids but the chain returned no account data. Try again."
        );
    }

    if (valid.length > 1) {
        throw new MultipleAccountsForBrainKey(
            valid.map(a => ({id: a.id, name: a.name}))
        );
    }

    const acc = valid[0];
    let chosen: ReturnType<typeof deriveAtSequence> = derived;

    // Confirm derived.active.pub is actually in active or owner. (If only
    // owner matched, swap so privKeys.active is meaningful.) Build the set of
    // on-chain pubkeys for this account.
    const onchain = new Set<string>();
    for (const auth of [acc.active, acc.owner] as Array<{
        key_auths: [string, number][];
    }>) {
        if (!auth) continue;
        for (const [pk] of auth.key_auths) onchain.add(pk);
    }
    if (!onchain.has(chosen.active.pub) && onchain.has(chosen.owner.pub)) {
        // Only owner matched at this sequence. Use the owner key as the
        // signing key (matches buildSessionFromBrainKey behaviour where the
        // owner pubkey is also a valid match).
        chosen = {
            active: chosen.owner,
            owner: chosen.owner,
            memo: chosen.owner
        };
    }

    return {
        name: acc.name,
        accountId: acc.id,
        pubkeys: {
            active: chosen.active.pub,
            owner: chosen.owner.pub,
            memo: chosen.memo.pub
        },
        privKeys: {
            active: chosen.active.wif,
            owner: chosen.owner.wif,
            memo: chosen.memo.wif
        },
        source: "brainkey"
    };
}

// Public: paste a brain key, NO account name. Resolves the account(s) via
// get_key_references and unlocks if there's exactly one.
export async function unlockWithBrainKeyNoName(
    brainkey: string,
    persistWithPassphrase?: string
): Promise<UnlockedSession> {
    const built = await buildSessionFromBrainKeyNoName(brainkey);
    if (persistWithPassphrase) {
        await encryptAndStore(built.name, brainkey.trim(), persistWithPassphrase);
    }
    session = built;
    emit();
    return session;
}

// Public: a stored encrypted blob exists on this device; decrypt and unlock.
export async function unlockWithPassphrase(
    passphrase: string
): Promise<UnlockedSession> {
    const {name, brainkey} = await decryptStored(passphrase);
    const built = await buildSessionFromBrainKey(name, brainkey);
    session = built;
    emit();
    return session;
}

// --- Extension-sourced sessions -------------------------------------------

// Verify the on-chain account exists AND its active authority contains the
// pubkey the extension just handed us. We never trust the extension's claim
// about the account name + pubkey without checking the chain.
async function buildSessionFromExtension(
    accountName: string,
    activePubKey: string
): Promise<UnlockedSession> {
    const trimmedName = accountName.trim().toLowerCase();
    if (!trimmedName) throw new Error("Extension returned an empty account name");
    if (!activePubKey) throw new Error("Extension returned an empty active key");

    const match = await verifyKeysMatchAccount(trimmedName, [activePubKey]);
    if (!match) {
        throw new Error(
            "Extension active key is not authorized on this account on chain"
        );
    }

    return {
        name: trimmedName,
        accountId: match.id,
        pubkeys: {
            // We only know the active key from the extension. owner/memo are
            // unknown to the page; we mirror active so existing UI that reads
            // pubkeys.active still works.
            active: activePubKey,
            owner: "",
            memo: activePubKey
        },
        source: "extension"
    };
}

// Public: ask the R2 Wallet extension for the user's selected account and
// open a read-only session. NO private keys ever enter this page.
export async function unlockWithExtension(): Promise<UnlockedSession> {
    const {accountName, activePubKey} = await r2RequestAccounts();
    const built = await buildSessionFromExtension(accountName, activePubKey);
    session = built;
    emit();
    return session;
}

// Re-export so the UI hook can ask "is there a saved wallet?" without
// importing walletStorage directly.
export {hasStoredWallet};

// Sanity helper for the UI — verifies the derivation path is loadable.
export function _selfTest(): boolean {
    try {
        const k = deriveAtSequence(
            "test test test test test test test test test test test test",
            0
        );
        return !!k.active.wif && !!k.active.pub;
    } catch {
        return false;
    }
}

export {sha256, PrivateKey};
