// Live account data: balances + open orders. Polled every 4s while a session
// is active. Could be upgraded to chain subscription via set_subscribe_callback
// in a future pass.

import {useEffect, useState} from "react";
import {
    connect,
    getFullAccount,
    type FullAccount
} from "../lib/chain";

const POLL_MS = 4_000;

export function useAccountData(accountName: string | null): {
    data: FullAccount | null;
    error: string | null;
} {
    const [data, setData] = useState<FullAccount | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!accountName) {
            setData(null);
            setError(null);
            return;
        }
        let cancelled = false;
        let timer: number | null = null;

        const tick = async () => {
            try {
                await connect();
                const fa = await getFullAccount(accountName);
                if (cancelled) return;
                setData(fa);
                setError(null);
            } catch (e) {
                if (cancelled) return;
                setError(e instanceof Error ? e.message : "fetch failed");
            } finally {
                if (!cancelled) timer = window.setTimeout(tick, POLL_MS);
            }
        };
        tick();

        return () => {
            cancelled = true;
            if (timer !== null) window.clearTimeout(timer);
        };
    }, [accountName]);

    return {data, error};
}
