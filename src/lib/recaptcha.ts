// Google reCAPTCHA v2 loader. Loads the script tag once on demand and
// exposes promise-based render/reset helpers.

import {RECAPTCHA_SITE_KEY} from "./signup";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function g(): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (window as any).grecaptcha;
}

function ready(): boolean {
    const gr = g();
    return !!gr && typeof gr.render === "function";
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
        const id = "recaptcha-script";
        if (document.getElementById(id)) {
            // Script already in flight — poll for grecaptcha.
            const start = Date.now();
            const tick = () => {
                if (ready()) {
                    resolve();
                } else if (Date.now() - start > 15_000) {
                    reject(new Error("reCAPTCHA script took too long"));
                } else {
                    setTimeout(tick, 100);
                }
            };
            tick();
            return;
        }
        const s = document.createElement("script");
        s.id = id;
        s.src = "https://www.google.com/recaptcha/api.js?render=explicit";
        s.async = true;
        s.defer = true;
        s.onload = () => {
            const start = Date.now();
            const tick = () => {
                if (ready()) {
                    resolve();
                } else if (Date.now() - start > 15_000) {
                    reject(new Error("reCAPTCHA failed to initialise"));
                } else {
                    setTimeout(tick, 100);
                }
            };
            tick();
        };
        s.onerror = () =>
            reject(new Error("Could not load reCAPTCHA script (network blocked?)"));
        document.head.appendChild(s);
    });
    return loadingPromise;
}

export interface RecaptchaWidget {
    widgetId: number;
    reset: () => void;
}

export async function renderRecaptcha(
    container: HTMLElement,
    onToken: (token: string) => void,
    onExpired?: () => void
): Promise<RecaptchaWidget> {
    await loadRecaptcha();
    const gr = g();
    const widgetId = gr.render(container, {
        sitekey: RECAPTCHA_SITE_KEY,
        theme: "dark",
        callback: onToken,
        "expired-callback": onExpired,
        "error-callback": onExpired
    });
    return {
        widgetId,
        reset: () => gr.reset(widgetId)
    };
}
