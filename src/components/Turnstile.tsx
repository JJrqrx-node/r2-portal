// Cloudflare Turnstile widget.
//
// Renders an invisible-by-default Managed challenge that issues a short-lived
// token the server verifies against challenges.cloudflare.com/turnstile/v0/siteverify.
//
// Behavior:
//   - If VITE_TURNSTILE_SITE_KEY is not set at build time, the component
//     renders nothing and immediately invokes onToken("") so signup remains
//     unblocked. This lets us ship the code path before the secrets land.
//   - The challenge script is loaded from challenges.cloudflare.com. CSP must
//     allow script-src, connect-src, and frame-src for that origin.
//   - Token is single-use and ~5min TTL. Parent should clear it after submit
//     by calling reset() via the imperative ref or by remounting.

import {useEffect, useRef} from "react";

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string) || "";
const SCRIPT_SRC =
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare global {
    interface Window {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        turnstile?: any;
    }
}

let scriptLoading: Promise<void> | null = null;

function loadScript(): Promise<void> {
    if (typeof window === "undefined") return Promise.resolve();
    if (window.turnstile) return Promise.resolve();
    if (scriptLoading) return scriptLoading;
    scriptLoading = new Promise<void>((resolve, reject) => {
        const existing = document.querySelector(
            `script[src="${SCRIPT_SRC}"]`
        ) as HTMLScriptElement | null;
        if (existing) {
            existing.addEventListener("load", () => resolve(), {once: true});
            existing.addEventListener(
                "error",
                () => reject(new Error("turnstile script failed to load")),
                {once: true}
            );
            return;
        }
        const s = document.createElement("script");
        s.src = SCRIPT_SRC;
        s.async = true;
        s.defer = true;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("turnstile script failed to load"));
        document.head.appendChild(s);
    });
    return scriptLoading;
}

interface TurnstileProps {
    onToken: (token: string) => void;
    onError?: (err: string) => void;
    theme?: "light" | "dark" | "auto";
    // Bump this number to force a widget reset (re-render produces a new token).
    resetNonce?: number;
}

export function Turnstile({
    onToken,
    onError,
    theme = "dark",
    resetNonce = 0
}: TurnstileProps) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const widgetIdRef = useRef<string | null>(null);

    useEffect(() => {
        if (!SITE_KEY) {
            // No site key configured yet: pass a sentinel token so server
            // (which also lacks a secret) skips verification gracefully.
            onToken("");
            return;
        }
        let cancelled = false;
        loadScript()
            .then(() => {
                if (cancelled || !hostRef.current || !window.turnstile) return;
                // Tear down any prior widget on this host.
                if (widgetIdRef.current) {
                    try {
                        window.turnstile.remove(widgetIdRef.current);
                    } catch {
                        // ignore
                    }
                    widgetIdRef.current = null;
                }
                widgetIdRef.current = window.turnstile.render(hostRef.current, {
                    sitekey: SITE_KEY,
                    theme,
                    callback: (token: string) => {
                        onToken(token);
                    },
                    "error-callback": () => {
                        if (onError) onError("turnstile challenge failed");
                    },
                    "expired-callback": () => {
                        // Token expired — clear it so the user re-challenges.
                        onToken("");
                    }
                });
            })
            .catch(e => {
                if (onError) onError(e instanceof Error ? e.message : String(e));
            });
        return () => {
            cancelled = true;
            if (widgetIdRef.current && window.turnstile) {
                try {
                    window.turnstile.remove(widgetIdRef.current);
                } catch {
                    // ignore
                }
                widgetIdRef.current = null;
            }
        };
        // resetNonce intentionally in deps so bumping it remounts the widget.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [resetNonce]);

    if (!SITE_KEY) return null;
    return <div ref={hostRef} className="cf-turnstile-host" />;
}

export const TURNSTILE_CONFIGURED = !!SITE_KEY;
