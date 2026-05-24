// Thin typed wrapper around @r-squared/rsquared-js-ws.
// Exposes connect, lookup helpers, ticker / order book / fill history,
// market subscription, account lookup, and broadcast.

import {Apis} from "@r-squared/rsquared-js-ws";

export const RQRX_NODES = [
    "wss://node01.rsquared.digital:8090",
    "wss://node02.rsquared.digital:8090",
    "wss://node03.rsquared.digital:8090"
];

export const RQRX_CHAIN_ID =
    "a89f8a1cd2a699e5c521b87cc6210198ed0aad9e2a483322c6db2c391b278f64";

let connectPromise: Promise<void> | null = null;
let activeNode: string | null = null;

export function getActiveNode(): string | null {
    return activeNode;
}

export function connect(node: string = RQRX_NODES[0]): Promise<void> {
    if (connectPromise && activeNode === node) return connectPromise;
    activeNode = node;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inst: any = (Apis as any).instance(node, true);
    const p: Promise<void> = inst.init_promise.then(() => {
        /* connected */
    });
    connectPromise = p;
    return p;
}

export async function reconnect(node: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    try { await (Apis as any).close(); } catch { /* ignore */ }
    connectPromise = null;
    activeNode = null;
    await connect(node);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbApi(): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (Apis as any).instance().db_api();
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function historyApi(): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (Apis as any).instance().history_api();
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function networkApi(): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (Apis as any).instance().network_api();
}

// --- Assets ---------------------------------------------------------------

export interface AssetInfo {
    id: string;
    symbol: string;
    precision: number;
}

export async function getAssets(symbols: string[]): Promise<AssetInfo[]> {
    const raw = await dbApi().exec("lookup_asset_symbols", [symbols]);
    return raw.map((a: AssetInfo) => ({
        id: a.id,
        symbol: a.symbol,
        precision: a.precision
    }));
}

export async function getAssetById(id: string): Promise<AssetInfo | null> {
    const objs = await dbApi().exec("get_objects", [[id]]);
    const a = objs?.[0];
    if (!a) return null;
    return {id: a.id, symbol: a.symbol, precision: a.precision};
}

// Batch lookup of multiple assets by id. Returns a map for convenience.
export async function getAssetsByIds(ids: string[]): Promise<Record<string, AssetInfo>> {
    if (!ids.length) return {};
    const objs = await dbApi().exec("get_objects", [ids]);
    const out: Record<string, AssetInfo> = {};
    for (const a of objs || []) {
        if (a && a.id) {
            out[a.id] = {id: a.id, symbol: a.symbol, precision: a.precision};
        }
    }
    return out;
}

// --- Market data ----------------------------------------------------------

export interface Ticker {
    base: string;
    quote: string;
    latest: string;
    lowest_ask: string;
    highest_bid: string;
    percent_change: string;
    base_volume: string;
    quote_volume: string;
    time: string;
}

export function getTicker(base: string, quote: string): Promise<Ticker> {
    return dbApi().exec("get_ticker", [base, quote, false]);
}

export interface OrderBookLevel {
    price: string;
    base: string;
    quote: string;
}

export interface OrderBook {
    base: string;
    quote: string;
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
}

export function getOrderBook(
    base: string,
    quote: string,
    limit = 20
): Promise<OrderBook> {
    return dbApi().exec("get_order_book", [base, quote, limit]);
}

export interface MarketHistoryBucket {
    key: {base: string; quote: string; seconds: number; open: string};
    high_base: string;
    high_quote: string;
    low_base: string;
    low_quote: string;
    open_base: string;
    open_quote: string;
    close_base: string;
    close_quote: string;
    base_volume: string;
    quote_volume: string;
}

export function getMarketHistory(
    baseId: string,
    quoteId: string,
    bucketSeconds: number,
    startISO: string,
    endISO: string
): Promise<MarketHistoryBucket[]> {
    // get_market_history lives on the history API, not the database API.
    // The db API rejects with "method not found" otherwise.
    return historyApi().exec("get_market_history", [
        baseId,
        quoteId,
        bucketSeconds,
        startISO,
        endISO
    ]);
}

// Supported bucket sizes from the chain. RQRX exposes:
// [60, 300, 900, 1800, 3600, 14400, 86400].
export function getMarketHistoryBuckets(): Promise<number[]> {
    return historyApi().exec("get_market_history_buckets", []);
}

// Subscribe to live market events. The chain calls `cb` with an array of
// fill_order operations and order book deltas whenever the market mutates.
// Returns an unsubscribe function.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function subscribeToMarket(
    base: string,
    quote: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cb: (notice: any) => void
): Promise<() => Promise<void>> {
    await dbApi().exec("subscribe_to_market", [cb, base, quote]);
    return async () => {
        try {
            await dbApi().exec("unsubscribe_from_market", [base, quote]);
        } catch { /* ignore */ }
    };
}

// Recent fills. Each entry has an op.fill_order with pays/receives.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getRecentTrades(
    baseId: string,
    quoteId: string,
    limit = 50
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any[]> {
    return historyApi().exec("get_fill_order_history", [baseId, quoteId, limit]);
}

// --- Accounts -------------------------------------------------------------

// Normalized to match the rest of the app, which uses {asset_id, amount}
// throughout (e.g. transfer ops). The raw chain object that comes back from
// get_full_accounts uses {asset_type, balance}; getFullAccount() rewrites it.
export interface AccountBalance {
    asset_id: string;
    amount: string;
}

interface RawAccountBalance {
    id?: string;
    owner?: string;
    asset_type?: string;
    balance?: string | number;
    asset_id?: string;
    amount?: string | number;
}

export interface LimitOrder {
    id: string;
    seller: string;
    for_sale: string;
    sell_price: {
        base: {amount: string; asset_id: string};
        quote: {amount: string; asset_id: string};
    };
    expiration: string;
}

export interface FullAccount {
    account: {id: string; name: string; options?: unknown};
    balances: AccountBalance[];
    limit_orders: LimitOrder[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [k: string]: any;
}

export async function getFullAccount(
    nameOrId: string
): Promise<FullAccount | null> {
    const raw = await dbApi().exec("get_full_accounts", [[nameOrId], false]);
    if (!raw?.length) return null;
    // get_full_accounts returns [[key, value], ...]
    const entry = raw[0][1];
    // The chain emits each balance as {id, owner, asset_type, balance,
    // maintenance_flag}. The rest of the app (transfer ops, render code)
    // uses {asset_id, amount}, so we normalize once here.
    const rawBalances: RawAccountBalance[] = entry.balances || [];
    const balances: AccountBalance[] = rawBalances.map(b => ({
        asset_id: b.asset_id ?? b.asset_type ?? "",
        amount: String(b.amount ?? b.balance ?? "0")
    }));
    return {
        ...entry,
        account: entry.account,
        balances, // normalized {asset_id, amount} — spread above is overwritten
        limit_orders: entry.limit_orders || []
    };
}

export async function getAccount(
    nameOrId: string
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any | null> {
    const raw = await dbApi().exec("get_accounts", [[nameOrId]]);
    return raw?.[0] || null;
}

// Batch variant — used to resolve ["1.2.x", ...] -> [{id,name}, ...] for the
// brain-key sign-in flow where we don't know the account name yet.
export async function getAccountsByIds(
    ids: string[]
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<Array<any | null>> {
    if (!ids.length) return [];
    const raw = await dbApi().exec("get_accounts", [ids]);
    return Array.isArray(raw) ? raw : [];
}

// Look up every account that uses any of the given public keys in its active
// or owner authority. Returns one array per pubkey, each containing 1.2.x
// account ids. Used by brain-key sign-in to find the account without asking
// the user for the name.
export async function getKeyReferences(
    pubkeys: string[]
): Promise<string[][]> {
    if (!pubkeys.length) return [];
    const raw = await dbApi().exec("get_key_references", [pubkeys]);
    return Array.isArray(raw) ? raw : [];
}

// --- Broadcast ------------------------------------------------------------

export function broadcastTransaction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    signedTx: any
): Promise<unknown> {
    return networkApi().exec("broadcast_transaction", [signedTx]);
}

// --- Global object (head block / chain props) -----------------------------

export interface DynamicGlobal {
    head_block_number: number;
    time: string;
    head_block_id: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [k: string]: any;
}

export async function getDynamicGlobal(): Promise<DynamicGlobal> {
    const r = await dbApi().exec("get_objects", [["2.1.0"]]);
    return r[0];
}

// --- HTLC lookup ----------------------------------------------------------

export interface HtlcObject {
    id: string;                  // 1.16.x
    transfer: {
        from: string;            // 1.2.x
        to: string;              // 1.2.x
        amount: number | string;
        asset_id: string;
    };
    conditions: {
        hash_lock: {
            preimage_hash: [number, string]; // [2=SHA256, hex32]
            preimage_size: number;
        };
        time_lock: {
            expiration: string;  // ISO timestamp
        };
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [k: string]: any;
}

/** List HTLCs where `to` is the given account. The chain pages by id and
 *  limits to 100 per call — we walk the list until we either find a match or
 *  exhaust the page. */
export async function getHtlcsByTo(
    accountId: string,
    startId: string = "1.16.0",
    limit: number = 100
): Promise<HtlcObject[]> {
    return await dbApi().exec("get_htlc_by_to", [accountId, startId, limit]);
}

/** List HTLCs where `from` is the given account. */
export async function getHtlcsByFrom(
    accountId: string,
    startId: string = "1.16.0",
    limit: number = 100
): Promise<HtlcObject[]> {
    return await dbApi().exec("get_htlc_by_from", [accountId, startId, limit]);
}

/** Find an HTLC by hashlock among those where the given account is the
 *  recipient. Used by the deposit flow to discover the R-Squared HTLC EES
 *  created for us. Returns null if not yet posted. */
export async function findHtlcByHashlock(
    toAccountId: string,
    hashlockHex: string
): Promise<HtlcObject | null> {
    const target = hashlockHex.toLowerCase().replace(/^0x/, "");
    const htlcs = await getHtlcsByTo(toAccountId);
    for (const h of htlcs) {
        const ph = h?.conditions?.hash_lock?.preimage_hash;
        if (Array.isArray(ph) && typeof ph[1] === "string") {
            if (ph[1].toLowerCase() === target) return h;
        }
    }
    return null;
}
