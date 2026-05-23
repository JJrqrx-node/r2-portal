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
    // Ask any already-loaded wallets to announce themselves.
    window.dispatchEvent(new Event("eip6963:requestProvider"));

    // Fallback: legacy `window.ethereum` (single wallet, no EIP-6963).
    // We synthesize a detail entry so users on old MM versions still see it.
    setTimeout(() => {
        const eth = (window as unknown as {ethereum?: Eip1193Provider})
            .ethereum;
        if (eth && detectedProviders.size === 0) {
            detectedProviders.set("legacy-window-ethereum", {
                info: {
                    uuid: "legacy-window-ethereum",
                    name: "Browser Wallet",
                    icon:
                        "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2310b981'><path d='M21 18v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1h-9a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h9zm-8-7a2 2 0 0 0-2 2 2 2 0 0 0 2 2h9V11h-9z'/></svg>",
                    rdns: "legacy"
                },
                provider: eth
            });
            notify();
        }
    }, 250);
}

export function listProviders(): Eip6963ProviderDetail[] {
    init();
    return Array.from(detectedProviders.values());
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
