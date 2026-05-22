// Live ETH/USD price hook with provider fallback.
//
// CoinGecko's free demo endpoint is aggressively rate-limited per client IP
// (429s are common). When it fails we fall back to Coinbase's public spot
// price endpoint, which is CORS-enabled and effectively unlimited.
//
// Both endpoints are whitelisted in vercel.json's connect-src CSP directive.

import {useEffect, useRef, useState} from "react";

const REFRESH_MS = 30_000;

type Provider = {
    name: string;
    url: string;
    parse: (j: unknown) => number | null;
};

const PROVIDERS: Provider[] = [
    {
        name: "coingecko",
        url:
            "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd",
        parse: (j: unknown) => {
            const v = (j as {ethereum?: {usd?: unknown}})?.ethereum?.usd;
            return typeof v === "number" && isFinite(v) && v > 0 ? v : null;
        }
    },
    {
        name: "coinbase",
        url: "https://api.coinbase.com/v2/prices/ETH-USD/spot",
        parse: (j: unknown) => {
            const amt = (j as {data?: {amount?: unknown}})?.data?.amount;
            const n =
                typeof amt === "string"
                    ? parseFloat(amt)
                    : typeof amt === "number"
                      ? amt
                      : NaN;
            return isFinite(n) && n > 0 ? n : null;
        }
    }
];

async function fetchFromProvider(p: Provider): Promise<number | null> {
    try {
        const r = await fetch(p.url, {cache: "no-store"});
        if (!r.ok) return null;
        const j = await r.json();
        return p.parse(j);
    } catch {
        return null;
    }
}

export function useEthPrice(): {
    price: number | null;
    error: string | null;
    source: string | null;
    lastUpdated: Date | null;
} {
    const [price, setPrice] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [source, setSource] = useState<string | null>(null);
    const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
    const cancelled = useRef(false);

    useEffect(() => {
        cancelled.current = false;

        const fetchOnce = async () => {
            for (const p of PROVIDERS) {
                const v = await fetchFromProvider(p);
                if (cancelled.current) return;
                if (v !== null) {
                    setPrice(v);
                    setSource(p.name);
                    setLastUpdated(new Date());
                    setError(null);
                    return;
                }
            }
            // All providers failed.
            if (!cancelled.current) {
                setError("All ETH price sources unavailable");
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

    return {price, error, source, lastUpdated};
}
