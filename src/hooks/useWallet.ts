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
    unlockWithBrainKeyNoName,
    unlockWithExtension,
    unlockWithPassphrase
} from "../lib/wallet";
import {getStoredWalletName} from "../lib/walletStorage";
import {
    isExtensionAvailable,
    subscribeSessionLifecycle,
    waitForProvider
} from "../lib/r2wallet";

export interface WalletState {
    session: ReturnType<typeof getSession>;
    storedWalletName: string | null; // name of the saved wallet if any
    extensionAvailable: boolean;
    loginWithBrainKey: (
        accountName: string,
        brainkey: string,
        persistWithPassphrase?: string
    ) => Promise<void>;
    loginWithBrainKeyNoName: (
        brainkey: string,
        persistWithPassphrase?: string
    ) => Promise<void>;
    loginWithPassphrase: (passphrase: string) => Promise<void>;
    loginWithExtension: () => Promise<void>;
    lock: () => void;
    signOut: () => void;
}

export function useWallet(): WalletState {
    const [session, setSession] = useState(getSession());
    const [storedWalletName, setStoredWalletName] = useState<string | null>(
        () => (hasStoredWallet() ? getStoredWalletName() : null)
    );
    const [extensionAvailable, setExtensionAvailable] = useState<boolean>(() =>
        isExtensionAvailable()
    );

    useEffect(() => {
        return onSessionChange(() => {
            setSession(getSession());
            setStoredWalletName(
                hasStoredWallet() ? getStoredWalletName() : null
            );
        });
    }, []);

    // The extension's content script may not have injected yet at first paint.
    // Wait briefly and re-check so the LoginPanel can switch its CTA from
    // "Install R2 Wallet" to "Connect R2 Wallet" without a manual refresh.
    useEffect(() => {
        let cancelled = false;
        waitForProvider(3000).then(p => {
            if (cancelled) return;
            setExtensionAvailable(!!p);
        });
        return () => {
            cancelled = true;
        };
    }, []);

    // When the extension is the source of the current session, react to its
    // own disconnect / account-switch events by ending the dapp session.
    useEffect(() => {
        if (!session || session.source !== "extension") return;
        const unsub = subscribeSessionLifecycle(event => {
            // disconnect  -> user clicked Disconnect inside the extension
            // accountsChanged -> user switched to a different account; safest
            //                    behaviour is to sign out and let them connect
            //                    again to refresh the on-chain verification.
            if (event === "disconnect" || event === "accountsChanged") {
                walletLock();
            }
        });
        return unsub;
    }, [session]);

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

    const loginWithBrainKeyNoName = useCallback(
        async (brainkey: string, persistWithPassphrase?: string) => {
            await unlockWithBrainKeyNoName(brainkey, persistWithPassphrase);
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

    const loginWithExtension = useCallback(async () => {
        await unlockWithExtension();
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
        extensionAvailable,
        loginWithBrainKey,
        loginWithBrainKeyNoName,
        loginWithPassphrase,
        loginWithExtension,
        lock,
        signOut
    };
}
