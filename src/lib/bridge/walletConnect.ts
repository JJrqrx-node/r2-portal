// EIP-6963 multi-injected wallet discovery.
//
// The old `window.ethereum` pattern only exposes a single wallet — whichever
// one won the race to mount first. EIP-6963 fixes this with a discovery
// protocol: each installed wallet announces itself via a custom event, and
// dapps listen and present a picker. Supports MetaMask, Rabby, Brave Wallet,
// Coinbase Wallet, Trust, Phantom (EVM), OKX, Frame, and many more.
//
// We follow the spec at https://eips.ethereum.org/EIPS/eip-6963.

export interface Eip1193Provider {
    request: (args: {
        method: string;
        params?: unknown[] | object;
    }) => Promise<unknown>;
    on?: (event: string, listener: (...args: unknown[]) => void) => void;
    removeListener?: (
        event: string,
        listener: (...args: unknown[]) => void
    ) => void;
}

export interface Eip6963ProviderInfo {
    uuid: string;
    name: string;
    icon: string; // data URI
    rdns: string; // reverse-dns identifier, e.g. "io.metamask"
}

export interface Eip6963ProviderDetail {
    info: Eip6963ProviderInfo;
    provider: Eip1193Provider;
}

type AnnounceEvent = CustomEvent<Eip6963ProviderDetail>;

const detectedProviders = new Map<string, Eip6963ProviderDetail>();
const listeners = new Set<() => void>();
let initialized = false;

function notify() {
    listeners.forEach((l) => {
        try {
            l();
        } catch {
            // ignore
        }
    });
}

// Heuristic icons for legacy `window.ethereum` providers that don't speak
// EIP-6963. The MetaMask fox is well-known so we ship a small data URI to
// avoid loading from a third-party CDN (CSP would block it anyway).
const FOX_ICON =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><path fill='%23E2761B' d='M30.4 1.6 17.6 11l2.3-5.6z'/><path fill='%23E4761B' d='M1.6 1.6 14.3 11.1 12.1 5.4zM26 22.3l-3.4 5.2 7.3 2 2.1-7.1zm-26 0 2 7.1 7.4-2-3.4-5.2z'/></svg>";
const GENERIC_WALLET_ICON =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2310b981'><path d='M21 18v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1h-9a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h9zm-8-7a2 2 0 0 0-2 2 2 2 0 0 0 2 2h9V11h-9z'/></svg>";

interface InjectedEthereum extends Eip1193Provider {
    isMetaMask?: boolean;
    isCoinbaseWallet?: boolean;
    isRabby?: boolean;
    isBraveWallet?: boolean;
    isTrust?: boolean;
    isFrame?: boolean;
    providers?: InjectedEthereum[];
}

// Returns true if any already-detected provider matches the given rdns.
// Used to skip the legacy window.ethereum fallback when the same wallet
// has already announced itself via EIP-6963 (avoids duplicate entries).
function hasProviderWithRdns(rdns: string): boolean {
    for (const p of detectedProviders.values()) {
        if (p.info.rdns === rdns) return true;
    }
    return false;
}

function adoptLegacyEthereum(): void {
    const win = window as unknown as {ethereum?: InjectedEthereum};
    const eth = win.ethereum;
    if (!eth) return;
    // Some wallets (Coinbase + MetaMask co-installed, MM mobile, Brave)
    // expose multiple providers under `ethereum.providers`. Adopt each.
    const candidates: InjectedEthereum[] = Array.isArray(eth.providers)
        ? eth.providers
        : [eth];
    for (const p of candidates) {
        const uuid = identifyLegacyProvider(p);
        if (detectedProviders.has(uuid)) continue;
        const {name, icon, rdns} = describeLegacyProvider(p);
        // Skip if the same wallet (by rdns) already announced via EIP-6963.
        // This is the common case in modern Chrome/Firefox: MetaMask emits
        // both the EIP-6963 event AND sets window.ethereum, and we'd
        // otherwise show two MetaMask buttons.
        if (rdns !== "legacy" && hasProviderWithRdns(rdns)) continue;
        detectedProviders.set(uuid, {
            info: {uuid, name, icon, rdns},
            provider: p
        });
        notify();
    }
}

function identifyLegacyProvider(p: InjectedEthereum): string {
    if (p.isMetaMask) return "legacy-metamask";
    if (p.isCoinbaseWallet) return "legacy-coinbase";
    if (p.isRabby) return "legacy-rabby";
    if (p.isBraveWallet) return "legacy-brave";
    if (p.isTrust) return "legacy-trust";
    if (p.isFrame) return "legacy-frame";
    return "legacy-window-ethereum";
}

function describeLegacyProvider(p: InjectedEthereum): {
    name: string;
    icon: string;
    rdns: string;
} {
    if (p.isMetaMask)
        return {name: "MetaMask", icon: FOX_ICON, rdns: "io.metamask"};
    if (p.isCoinbaseWallet)
        return {
            name: "Coinbase Wallet",
            icon: GENERIC_WALLET_ICON,
            rdns: "com.coinbase.wallet"
        };
    if (p.isRabby)
        return {name: "Rabby", icon: GENERIC_WALLET_ICON, rdns: "io.rabby"};
    if (p.isBraveWallet)
        return {
            name: "Brave Wallet",
            icon: GENERIC_WALLET_ICON,
            rdns: "com.brave.wallet"
        };
    if (p.isTrust)
        return {
            name: "Trust Wallet",
            icon: GENERIC_WALLET_ICON,
            rdns: "com.trustwallet"
        };
    if (p.isFrame)
        return {name: "Frame", icon: GENERIC_WALLET_ICON, rdns: "sh.frame"};
    return {
        name: "Browser Wallet",
        icon: GENERIC_WALLET_ICON,
        rdns: "legacy"
    };
}

function init(): void {
    if (initialized || typeof window === "undefined") return;
    initialized = true;
    window.addEventListener("eip6963:announceProvider", ((
        ev: AnnounceEvent
    ) => {
        const detail = ev.detail;
        if (!detail || !detail.info || !detail.provider) return;
        const existing = detectedProviders.get(detail.info.uuid);
        if (existing && existing.provider === detail.provider) return;
        detectedProviders.set(detail.info.uuid, detail);
        notify();
    }) as EventListener);

    // Ask any already-loaded wallets to announce themselves. Some wallets
    // (notably MetaMask on Firefox) inject late, so we re-broadcast the
    // discovery request on a short schedule for the first ~3 seconds.
    // Each re-broadcast is also paired with a legacy-window.ethereum sweep
    // so we catch wallets that don't speak EIP-6963 yet.
    const requestAndSweep = () => {
        window.dispatchEvent(new Event("eip6963:requestProvider"));
        adoptLegacyEthereum();
    };
    requestAndSweep();
    // Immediately, then 100ms, 300ms, 600ms, 1.2s, 2.4s. Firefox MetaMask
    // typically injects within 500–1500ms after DOM ready.
    [100, 300, 600, 1200, 2400].forEach((ms) => {
        setTimeout(requestAndSweep, ms);
    });

    // Also re-sweep on the standard lifecycle events: DOMContentLoaded fires
    // before most extension injection, `load` fires after. We catch both.
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", requestAndSweep, {
            once: true
        });
    }
    window.addEventListener("load", requestAndSweep, {once: true});
    // MetaMask fires this when it finishes initializing; predates EIP-6963.
    window.addEventListener("ethereum#initialized", requestAndSweep, {
        once: true
    });
}

export function listProviders(): Eip6963ProviderDetail[] {
    init();
    return Array.from(detectedProviders.values());
}

// Manually trigger another discovery sweep. Exposed so the UI can offer a
// "Refresh wallets" button when a user has a wallet installed but it didn't
// show up — a known issue on Firefox + MetaMask where the extension injects
// after our initial discovery window has closed.
export function refreshProviders(): void {
    if (typeof window === "undefined") return;
    init();
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    adoptLegacyEthereum();
}

export function onProvidersChange(cb: () => void): () => void {
    init();
    listeners.add(cb);
    return () => listeners.delete(cb);
}

// --- connect helpers -------------------------------------------------------

// Returns currently authorized accounts WITHOUT triggering a wallet popup.
// Used to detect already-connected wallets so we don't re-prompt the user.
export async function getAccounts(
    provider: Eip1193Provider
): Promise<string[]> {
    try {
        const accounts = (await provider.request({
            method: "eth_accounts"
        })) as string[];
        return accounts || [];
    } catch {
        return [];
    }
}

export async function requestAccounts(
    provider: Eip1193Provider
): Promise<string[]> {
    // Try the silent path first — if the site is already connected, this
    // avoids the popup and the "already pending" race entirely.
    const existing = await getAccounts(provider);
    if (existing.length > 0) return existing;
    const accounts = (await provider.request({
        method: "eth_requestAccounts"
    })) as string[];
    return accounts || [];
}

export async function getChainId(provider: Eip1193Provider): Promise<number> {
    const id = (await provider.request({method: "eth_chainId"})) as string;
    return parseInt(id, 16);
}

export async function ensureMainnet(
    provider: Eip1193Provider
): Promise<void> {
    const id = await getChainId(provider);
    if (id === 1) return;
    try {
        await provider.request({
            method: "wallet_switchEthereumChain",
            params: [{chainId: "0x1"}]
        });
    } catch (e) {
        throw new Error(
            `Please switch your wallet to Ethereum mainnet (got chain ${id}). ${(e as Error).message || ""}`
        );
    }
}
