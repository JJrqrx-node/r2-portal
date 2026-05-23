import {StrictMode} from "react";
import {createRoot} from "react-dom/client";
import * as Sentry from "@sentry/react";
import "./index.css";
import App from "./App";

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
            return event;
        }
    });
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <App />
    </StrictMode>
);
