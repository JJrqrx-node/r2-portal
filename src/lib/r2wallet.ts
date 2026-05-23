// R2 Wallet browser extension provider wrapper.
//
// This module isolates all interaction with the optional `window.rsquared`
// injected provider so the rest of the app never has to feature-detect or
// type-cast directly.
//
// The R2 Wallet extension (https://r-wallet-download.vercel.app) injects:
//
//   window.rsquared.isR2Wallet            true
//   window.rsquared.requestAccounts()     -> {accountName, activePubKey}
//   window.rsquared.disconnect()          -> void
//   window.rsquared.isConnected()         sync boolean
//   window.rsquared.on(event, cb)         event subscription
//   window.rsquared.off(event, cb)
//
// Events: "connect" | "disconnect" | "accountsChanged"
//
// The extension also dispatches a one-time DOM event on the window after the
// content-script has finished injecting:
//
//   window.addEventListener("r2wallet#initialized", ...)
//
// In Phase 1 we only use the extension for read-only sign-in. The extension's
// `signTransaction` in v0.1.10 only handles transfer ops, so trades, cancels,
// and bridge ops are guarded at the call sites with a friendly notice.

export interface R2WalletAccount {
    accountName: string;
    activePubKey: string;
}

export type R2WalletEvent = "connect" | "disconnect" | "accountsChanged";

export interface R2WalletProvider {
    isR2Wallet?: boolean;
    requestAccounts: () => Promise<R2WalletAccount>;
    disconnect: () => Promise<void> | void;
    isConnected: () => boolean;
    on: (event: R2WalletEvent, cb: (...args: unknown[]) => void) => void;
    off: (event: R2WalletEvent, cb: (...args: unknown[]) => void) => void;
}

declare global {
    interface Window {
        rsquared?: R2WalletProvider;
    }
}

// --- Detection -------------------------------------------------------------

// Sync — returns the current provider if the extension content script has
// already injected. May be null on first paint; callers that need to wait
// should use waitForProvider().
export function getProvider(): R2WalletProvider | null {
    if (typeof window === "undefined") return null;
    const p = window.rsquared;
    if (!p || !p.isR2Wallet) return null;
    return p;
}

// Resolves when the extension provider is available, or after `timeoutMs`.
// Listens for the `r2wallet#initialized` event the extension dispatches once
// its content script has wired up `window.rsquared`.
export function waitForProvider(timeoutMs = 1500): Promise<R2WalletProvider | null> {
    return new Promise(resolve => {
        const immediate = getProvider();
        if (immediate) {
            resolve(immediate);
            return;
        }
        if (typeof window === "undefined") {
            resolve(null);
            return;
        }
        let done = false;
        const onReady = () => {
            if (done) return;
            done = true;
            window.removeEventListener("r2wallet#initialized", onReady);
            resolve(getProvider());
        };
        window.addEventListener("r2wallet#initialized", onReady);
        window.setTimeout(() => {
            if (done) return;
            done = true;
            window.removeEventListener("r2wallet#initialized", onReady);
            resolve(getProvider());
        }, timeoutMs);
    });
}

// Returns true if the extension is currently installed AND has been injected
// into this page. False does NOT prove the extension is uninstalled — it may
// just not have finished initializing yet. Use waitForProvider() for that.
export function isExtensionAvailable(): boolean {
    return getProvider() !== null;
}

// --- Account request -------------------------------------------------------

// Asks the extension to surface the connect/approve UI and return the
// currently selected account. Throws if the user rejects or the extension is
// not installed.
export async function requestAccounts(): Promise<R2WalletAccount> {
    const provider = getProvider() || (await waitForProvider(2000));
    if (!provider) {
        throw new Error(
            "R2 Wallet extension not detected. Install it to connect."
        );
    }
    const res = await provider.requestAccounts();
    if (!res || !res.accountName || !res.activePubKey) {
        throw new Error("R2 Wallet returned an empty response");
    }
    return res;
}

// --- Disconnect ------------------------------------------------------------

// Best-effort: tells the extension to drop its connection to this site.
// Safe to call even when the extension is absent.
export async function disconnect(): Promise<void> {
    const provider = getProvider();
    if (!provider) return;
    try {
        await provider.disconnect();
    } catch {
        // ignore — the dapp side has already cleared its session
    }
}

// --- Event subscription helpers -------------------------------------------

// Subscribe to a provider event. Returns an unsubscribe function. Safely
// becomes a no-op if the provider is not installed.
export function subscribe(
    event: R2WalletEvent,
    cb: (...args: unknown[]) => void
): () => void {
    const provider = getProvider();
    if (!provider) return () => {};
    provider.on(event, cb);
    return () => {
        try {
            provider.off(event, cb);
        } catch {
            // ignore
        }
    };
}

// Convenience: subscribe to disconnect + accountsChanged with one call. The
// supplied callback receives the event name so the caller can decide whether
// to sign out, refresh the session, or do nothing.
export function subscribeSessionLifecycle(
    cb: (event: "disconnect" | "accountsChanged", payload?: unknown) => void
): () => void {
    const offDisc = subscribe("disconnect", () => cb("disconnect"));
    const offAcct = subscribe("accountsChanged", payload =>
        cb("accountsChanged", payload)
    );
    return () => {
        offDisc();
        offAcct();
    };
}
