// React hook wrapping the brain-key-only wallet store.
//
// Zero persistence. The brain key lives only as long as the user is typing.
// Once unlock succeeds, only the derived private keys are held in memory.
// Lock = wipe + log out. Refresh / close tab = log out.

import {useEffect, useState, useCallback} from "react";
import {
    getSession,
    lock as walletLock,
    onSessionChange,
    unlockWithBrainKey
} from "../lib/wallet";

export interface WalletState {
    session: ReturnType<typeof getSession>;
    loginWithBrainKey: (accountName: string, brainkey: string) => Promise<void>;
    lock: () => void;
}

export function useWallet(): WalletState {
    const [session, setSession] = useState(getSession());

    useEffect(() => {
        return onSessionChange(() => setSession(getSession()));
    }, []);

    const loginWithBrainKey = useCallback(
        async (accountName: string, brainkey: string) => {
            await unlockWithBrainKey(accountName, brainkey);
            setSession(getSession());
        },
        []
    );

    const lock = useCallback(() => {
        walletLock();
    }, []);

    return {session, loginWithBrainKey, lock};
}
