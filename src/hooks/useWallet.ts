// React hook wrapping the brain-key wallet store with optional encrypted
// persistence.
//
// Flow:
//   - First-time user: paste brain key (or generate new). Optionally provide
//     a passphrase to save the brain key encrypted in localStorage.
//   - Returning user (with stored blob): paste passphrase to decrypt + unlock.
//   - Lock: wipe memory, leave encrypted blob in place.
//   - Sign out: wipe memory AND the encrypted blob.

import {useEffect, useState, useCallback} from "react";
import {
    getSession,
    hasStoredWallet,
    lock as walletLock,
    onSessionChange,
    signOut as walletSignOut,
    unlockWithBrainKey,
    unlockWithPassphrase
} from "../lib/wallet";
import {getStoredWalletName} from "../lib/walletStorage";

export interface WalletState {
    session: ReturnType<typeof getSession>;
    storedWalletName: string | null; // name of the saved wallet if any
    loginWithBrainKey: (
        accountName: string,
        brainkey: string,
        persistWithPassphrase?: string
    ) => Promise<void>;
    loginWithPassphrase: (passphrase: string) => Promise<void>;
    lock: () => void;
    signOut: () => void;
}

export function useWallet(): WalletState {
    const [session, setSession] = useState(getSession());
    const [storedWalletName, setStoredWalletName] = useState<string | null>(
        () => (hasStoredWallet() ? getStoredWalletName() : null)
    );

    useEffect(() => {
        return onSessionChange(() => {
            setSession(getSession());
            setStoredWalletName(
                hasStoredWallet() ? getStoredWalletName() : null
            );
        });
    }, []);

    const loginWithBrainKey = useCallback(
        async (
            accountName: string,
            brainkey: string,
            persistWithPassphrase?: string
        ) => {
            await unlockWithBrainKey(accountName, brainkey, persistWithPassphrase);
            setSession(getSession());
            setStoredWalletName(
                hasStoredWallet() ? getStoredWalletName() : null
            );
        },
        []
    );

    const loginWithPassphrase = useCallback(async (passphrase: string) => {
        await unlockWithPassphrase(passphrase);
        setSession(getSession());
    }, []);

    const lock = useCallback(() => {
        walletLock();
    }, []);

    const signOut = useCallback(() => {
        walletSignOut();
        setStoredWalletName(null);
    }, []);

    return {
        session,
        storedWalletName,
        loginWithBrainKey,
        loginWithPassphrase,
        lock,
        signOut
    };
}
