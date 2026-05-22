// React hook wrapping the wallet store. Components call useWallet() to
// get the current session, account list, and unlock/lock actions.

import {useEffect, useState, useCallback} from "react";
import {
    deriveKeys,
    encryptKeys,
    getSession,
    getStoredAccount,
    listAccounts,
    lock as walletLock,
    onSessionChange,
    saveAccount,
    deleteAccount,
    unlock as walletUnlock,
    type StoredAccount,
    type KeyRole
} from "../lib/wallet";
import {getAccount} from "../lib/chain";

export interface WalletState {
    session: ReturnType<typeof getSession>;
    storedAccounts: StoredAccount[];
    refresh: () => Promise<void>;
    importAccount: (name: string, password: string) => Promise<void>;
    unlock: (name: string, password: string) => Promise<void>;
    lock: () => void;
    forgetAccount: (name: string) => Promise<void>;
}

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

    const importAccount = useCallback(
        async (name: string, password: string) => {
            // 1) Derive keys locally (BitShares scheme).
            const keys = deriveKeys(name, password);
            // 2) Look up chain account by name to grab id + pubkeys for verification.
            const acc = await getAccount(name);
            if (!acc) throw new Error(`Account "${name}" not found on chain`);
            // 3) Optional sanity: at least one of the derived pubkeys should
            //    match the on-chain active or owner authority. If neither
            //    matches, password is wrong (or it's a custom-key account).
            const onchainKeys = new Set<string>();
            for (const auth of [acc.active, acc.owner] as Array<{
                key_auths: [string, number][];
            }>) {
                if (!auth) continue;
                for (const [pk] of auth.key_auths) onchainKeys.add(pk);
            }
            const derivedPubs = [keys.active.pub, keys.owner.pub];
            const match = derivedPubs.some(p => onchainKeys.has(p));
            if (!match) {
                throw new Error(
                    "Password does not match this account's on-chain keys"
                );
            }
            // 4) Encrypt WIFs under the password and persist.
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
                accountId: acc.id,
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
        importAccount,
        unlock,
        lock,
        forgetAccount
    };
}
