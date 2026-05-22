// React hook wrapping the wallet store. Components use this to read the
// current session, list stored accounts, and trigger the three import
// flows (password, brain key, .bin file).

import {useEffect, useState, useCallback} from "react";
import {
    deriveKeysFromLogin,
    deriveKeysFromBrainKey,
    recoverFromBinFile,
    encryptKeys,
    getSession,
    getStoredAccount,
    listAccounts,
    lock as walletLock,
    onSessionChange,
    saveAccount,
    deleteAccount,
    unlock as walletUnlock,
    verifyKeysMatchAccount,
    type StoredAccount,
    type KeyRole
} from "../lib/wallet";

export interface WalletState {
    session: ReturnType<typeof getSession>;
    storedAccounts: StoredAccount[];
    refresh: () => Promise<void>;
    importByPassword: (name: string, password: string) => Promise<void>;
    importByBrainKey: (
        accountName: string,
        brainkey: string,
        localPassword: string,
        sequence?: number
    ) => Promise<void>;
    importByBackupFile: (
        accountName: string,
        bin: Uint8Array,
        binPassword: string,
        localPassword: string
    ) => Promise<void>;
    unlock: (name: string, password: string) => Promise<void>;
    lock: () => void;
    forgetAccount: (name: string) => Promise<void>;
}

// Try up to N sequences when verifying a brain key against an account.
const MAX_SEQ_TRIES = 20;

export function useWallet(): WalletState {
    const [session, setSession] = useState(getSession());
    const [storedAccounts, setStored] = useState<StoredAccount[]>([]);

    const refresh = useCallback(async () => {
        setStored(await listAccounts());
        setSession(getSession());
    }, []);

    useEffect(() => {
        refresh();
        return onSessionChange(() => setSession(getSession()));
    }, [refresh]);

    // --- Password import (Login scheme) -----------------------------------
    const importByPassword = useCallback(
        async (name: string, password: string) => {
            const keys = deriveKeysFromLogin(name, password);
            const match = await verifyKeysMatchAccount(name, [
                keys.active.pub,
                keys.owner.pub
            ]);
            if (!match) {
                throw new Error(
                    "Password does not match this account's on-chain keys"
                );
            }
            const encrypted = await encryptKeys(
                {
                    active: keys.active.wif,
                    owner: keys.owner.wif,
                    memo: keys.memo.wif
                } as Record<KeyRole, string>,
                password
            );
            const stored: StoredAccount = {
                name,
                accountId: match.id,
                pubkeys: {
                    active: keys.active.pub,
                    owner: keys.owner.pub,
                    memo: keys.memo.pub
                },
                encrypted
            };
            await saveAccount(stored);
            await walletUnlock(name, password);
            await refresh();
        },
        [refresh]
    );

    // --- Brain-key import -------------------------------------------------
    const importByBrainKey = useCallback(
        async (
            accountName: string,
            brainkey: string,
            localPassword: string,
            sequence?: number
        ) => {
            const trySeqs = sequence !== undefined
                ? [sequence]
                : Array.from({length: MAX_SEQ_TRIES}, (_, i) => i);
            let chosenKeys: ReturnType<typeof deriveKeysFromBrainKey> | null = null;
            let matchedId: string | null = null;
            for (const seq of trySeqs) {
                const k = deriveKeysFromBrainKey(brainkey, seq);
                const match = await verifyKeysMatchAccount(accountName, [
                    k.active.pub,
                    k.owner.pub
                ]);
                if (match) {
                    chosenKeys = k;
                    matchedId = match.id;
                    break;
                }
            }
            if (!chosenKeys || !matchedId) {
                throw new Error(
                    "Brain key does not derive any key authorized on this account"
                );
            }
            const encrypted = await encryptKeys(
                {
                    active: chosenKeys.active.wif,
                    owner: chosenKeys.owner.wif,
                    memo: chosenKeys.memo.wif
                } as Record<KeyRole, string>,
                localPassword
            );
            const stored: StoredAccount = {
                name: accountName,
                accountId: matchedId,
                pubkeys: {
                    active: chosenKeys.active.pub,
                    owner: chosenKeys.owner.pub,
                    memo: chosenKeys.memo.pub
                },
                encrypted
            };
            await saveAccount(stored);
            await walletUnlock(accountName, localPassword);
            await refresh();
        },
        [refresh]
    );

    // --- .bin backup import -----------------------------------------------
    const importByBackupFile = useCallback(
        async (
            accountName: string,
            bin: Uint8Array,
            binPassword: string,
            localPassword: string
        ) => {
            const {brainkey} = await recoverFromBinFile(bin, binPassword);
            // Now reuse brainkey flow.
            await importByBrainKey(accountName, brainkey, localPassword);
        },
        [importByBrainKey]
    );

    const unlock = useCallback(
        async (name: string, password: string) => {
            const stored = await getStoredAccount(name);
            if (!stored) throw new Error("Account not stored locally");
            await walletUnlock(name, password);
            await refresh();
        },
        [refresh]
    );

    const lock = useCallback(() => {
        walletLock();
    }, []);

    const forgetAccount = useCallback(
        async (name: string) => {
            await deleteAccount(name);
            if (session?.name === name) walletLock();
            await refresh();
        },
        [refresh, session]
    );

    return {
        session,
        storedAccounts,
        refresh,
        importByPassword,
        importByBrainKey,
        importByBackupFile,
        unlock,
        lock,
        forgetAccount
    };
}
