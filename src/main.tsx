import {StrictMode} from "react";
import {createRoot} from "react-dom/client";
import * as Sentry from "@sentry/react";
import "./index.css";
import App from "./App";

// One-time cleanup: purge the legacy `?bridge=1` localStorage flag from any
// browser that visited the alpha during the first gating scheme. The new
// gate is identity-based (signed-in account name allowlist) and does not
// use this key.
try {
    localStorage.removeItem("r2:bridge:enabled");
    localStorage.removeItem("r2:bridge:secret");
} catch {
    // ignore
}

// Sentry — initialized only when VITE_SENTRY_DSN is set so dev builds stay
// silent. Browser-side errors and unhandled rejections will be captured.
// No PII: brain keys, WIFs, and passphrases live in component state and
// never touch global stack frames, but we still scrub any URL query strings
// and request bodies defensively.
const dsn = (import.meta.env.VITE_SENTRY_DSN as string) || "";
if (dsn) {
    Sentry.init({
        dsn,
        environment: (import.meta.env.MODE as string) || "production",
        // Conservative sampling — error events only by default. Bump for
        // perf monitoring later.
        tracesSampleRate: 0,
        // No session replay, no auto-instrumented network capture of POST
        // bodies. We do NOT want signup payloads (which contain freshly
        // generated public keys, account name, and turnstile tokens) shipped
        // out to a 3rd party.
        sendDefaultPii: false,
        // Suppress noise from in-app browser hosts (Telegram WebApp, MetaMask
        // in-app browser, embedded WebViews) and known browser-extension
        // errors that originate outside our code.
        ignoreErrors: [
            // Telegram WebApp: thrown when r2dex.io is opened inside the
            // Telegram in-app browser and Telegram's injected bridge posts an
            // unknown method. Not from our code.
            "Error invoking postEvent: Method not found",
            "WebAppMethodUnsupported",
            // ResizeObserver loop benign warning (Chrome)
            "ResizeObserver loop limit exceeded",
            "ResizeObserver loop completed with undelivered notifications",
            // Network/abort noise — these are user-side connection issues,
            // not portal bugs
            "Non-Error promise rejection captured",
            "NetworkError when attempting to fetch resource",
            // Browser extension noise
            /chrome-extension:\/\//,
            /moz-extension:\/\//,
            // EvalError from CSP — polyfills (regenerator-runtime, function-bind
            // shim) use `new Function()` on first load. We've now allowed
            // 'unsafe-eval' in CSP so these stop firing, but legacy clients on
            // old service-workers cached without the update would still emit.
            /Refused to evaluate a string as JavaScript/i,
            "unsafe-eval"
        ],
        denyUrls: [
            // Browser extensions
            /chrome-extension:\/\//,
            /moz-extension:\/\//,
            // Anonymous scripts injected by host apps (Telegram WebApp,
            // MetaMask in-app browser, etc.). Real portal errors have a
            // proper /assets/index-*.js path.
            /^<anonymous>$/
        ],
        beforeSend(event) {
            // Strip any query strings from request URLs, just in case.
            if (event.request && typeof event.request.url === "string") {
                try {
                    const u = new URL(event.request.url);
                    u.search = "";
                    event.request.url = u.toString();
                } catch {
                    // ignore
                }
            }
            // Drop events whose ONLY in-stack frame is <anonymous> — these
            // come from in-app browser bridges (Telegram, MetaMask, etc.),
            // not from our code.
            const frames = event.exception?.values?.[0]?.stacktrace?.frames;
            if (frames && frames.length > 0) {
                const hasOurFrame = frames.some(
                    (f) =>
                        typeof f.filename === "string" &&
                        f.filename.includes("/assets/")
                );
                if (!hasOurFrame) return null;
            }
            return event;
        }
    });
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <App />
    </StrictMode>
);
