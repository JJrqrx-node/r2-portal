// Live ETH/USD price hook. CoinGecko's simple price endpoint is free,
// no key needed, and CORS-enabled. We poll every 30s with a small jitter
// to avoid synchronized swarms across users.

import {useEffect, useRef, useState} from "react";

const ENDPOINT =
    "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd";

const REFRESH_MS = 30_000;

export function useEthPrice(): {
    price: number | null;
    error: string | null;
    lastUpdated: Date | null;
} {
    const [price, setPrice] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
    const cancelled = useRef(false);

    useEffect(() => {
        cancelled.current = false;

        const fetchOnce = async () => {
            try {
                const r = await fetch(ENDPOINT, {cache: "no-store"});
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const j = await r.json();
                const v = j?.ethereum?.usd;
                if (typeof v !== "number") throw new Error("bad shape");
                if (cancelled.current) return;
                setPrice(v);
                setLastUpdated(new Date());
                setError(null);
            } catch (e) {
                if (cancelled.current) return;
                setError(e instanceof Error ? e.message : "fetch failed");
            }
        };

        fetchOnce();
        const jitter = Math.random() * 5_000;
        const id = window.setInterval(fetchOnce, REFRESH_MS + jitter);
        return () => {
            cancelled.current = true;
            window.clearInterval(id);
        };
    }, []);

    return {price, error, lastUpdated};
}
