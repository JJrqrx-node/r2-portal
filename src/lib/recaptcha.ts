// Google reCAPTCHA v3 loader. v3 is invisible — there's no widget to
// render. Instead we load the script with our site key as a render
// hint, then call grecaptcha.execute(siteKey, {action}) on demand to
// get a single-use token to send to the faucet.

import {RECAPTCHA_SITE_KEY} from "./signup";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function g(): any {
    if (typeof window === "undefined") return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (window as any).grecaptcha;
}

function ready(): boolean {
    const gr = g();
    return !!gr && typeof gr.execute === "function";
}

let loadingPromise: Promise<void> | null = null;

export function loadRecaptcha(): Promise<void> {
    if (typeof window === "undefined") {
        return Promise.reject(new Error("window unavailable"));
    }
    if (ready()) {
        return Promise.resolve();
    }
    if (loadingPromise) return loadingPromise;

    loadingPromise = new Promise((resolve, reject) => {
        const id = "recaptcha-v3-script";
        const waitReady = (start: number) => {
            const tick = () => {
                if (ready()) {
                    // grecaptcha.ready resolves after internal init.
                    const gr = g();
                    if (gr && typeof gr.ready === "function") {
                        gr.ready(() => resolve());
                    } else {
                        resolve();
                    }
                } else if (Date.now() - start > 15_000) {
                    reject(new Error("reCAPTCHA failed to initialise"));
                } else {
                    setTimeout(tick, 100);
                }
            };
            tick();
        };

        if (document.getElementById(id)) {
            waitReady(Date.now());
            return;
        }
        const s = document.createElement("script");
        s.id = id;
        s.src =
            "https://www.google.com/recaptcha/api.js?render=" +
            encodeURIComponent(RECAPTCHA_SITE_KEY);
        s.async = true;
        s.defer = true;
        s.onload = () => waitReady(Date.now());
        s.onerror = () =>
            reject(
                new Error("Could not load reCAPTCHA script (network blocked?)")
            );
        document.head.appendChild(s);
    });

    return loadingPromise;
}

// Execute the invisible v3 challenge for a given action and return the
// single-use token. The token expires after ~2 minutes.
export async function executeRecaptcha(action: string): Promise<string> {
    await loadRecaptcha();
    const gr = g();
    if (!gr || typeof gr.execute !== "function") {
        throw new Error("reCAPTCHA not ready");
    }
    return await gr.execute(RECAPTCHA_SITE_KEY, {action});
}
