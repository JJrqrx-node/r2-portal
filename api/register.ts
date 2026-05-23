// Eternal Capitol on-chain registrar endpoint (ESM).
//
// POST /api/register
//   body: { name, owner_key, active_key, memo_key? }
//   resp: { ok: true, account_id, tx_id } | { ok: false, error }
//
// Builds an `account_create` op with registrar = referrer = REGISTRAR_ID,
// signs it with REGISTRAR_ACTIVE_WIF, broadcasts it via RQRX_NODE_URL.
// Because the registrar (jj-r2) is a lifetime member, ~80% of cashback on
// network fees flows back to the registrar automatically.
//
// Env vars (Vercel encrypted):
//   REGISTRAR_ACTIVE_WIF  jj-r2 active-authority WIF
//   REGISTRAR_NAME        "jj-r2"
//   REGISTRAR_ID          "1.2.2002"
//   RQRX_NODE_URL         "wss://node03.rsquared.digital:8090"
//
// Rate limiting: in-memory per-IP token bucket. Lives only as long as the
// function instance — fine for v1. Move to KV/Upstash for v2.

interface VercelReq {
    method?: string;
    headers: Record<string, string | string[] | undefined>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any;
}
interface VercelRes {
    status(code: number): VercelRes;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json(body: any): void;
    setHeader(name: string, value: string): void;
    end(): void;
}

// --- Configuration --------------------------------------------------------

const REGISTRAR_ACTIVE_WIF = process.env.REGISTRAR_ACTIVE_WIF || "";
const REGISTRAR_NAME = process.env.REGISTRAR_NAME || "jj-r2";
const REGISTRAR_ID = process.env.REGISTRAR_ID || "1.2.2002";
const RQRX_NODE_URL =
    process.env.RQRX_NODE_URL || "wss://node03.rsquared.digital:8090";
const CHAIN_PREFIX = "RQRX";
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET || "";
const TURNSTILE_VERIFY_URL =
    "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// Shared secret allowing the R2 Wallet Chrome extension to bypass Turnstile.
// Constant-time compared in the handler. Distribution-side note: the value
// ships inside the extension bundle, so anyone who unzips the .crx can read
// it. Its purpose is not anti-replay — abuse protection still comes from the
// per-IP rate limiter and the jj-r2 RQRX balance ceiling. It's there to keep
// the public web form behind Turnstile while letting the extension register
// directly without prompting users to visit r2dex.io.
const EXTENSION_KEY = process.env.EXTENSION_KEY || "";

function constantTimeEqual(a: string, b: string): boolean {
    if (typeof a !== "string" || typeof b !== "string") return false;
    if (a.length !== b.length) return false;
    let out = 0;
    for (let i = 0; i < a.length; i++) {
        out |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return out === 0;
}

// --- Turnstile verification ----------------------------------------------
// Verifies a Cloudflare Turnstile token against the siteverify endpoint.
// Only enforced when TURNSTILE_SECRET is configured in the environment; if
// the secret is missing, we skip the check so the code path ships safely
// before the secret is provisioned. Once the secret lands, verification is
// mandatory and fail-closed.
async function verifyTurnstile(
    token: string,
    ip: string
): Promise<{ok: boolean; error?: string}> {
    if (!TURNSTILE_SECRET) return {ok: true};
    if (!token) {
        return {ok: false, error: "missing turnstile token"};
    }
    try {
        const form = new URLSearchParams();
        form.set("secret", TURNSTILE_SECRET);
        form.set("response", token);
        if (ip && ip !== "anon") form.set("remoteip", ip);

        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 8000);
        let res: Response;
        try {
            res = await fetch(TURNSTILE_VERIFY_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: form.toString(),
                signal: ctrl.signal
            });
        } finally {
            clearTimeout(to);
        }
        if (!res.ok) {
            return {ok: false, error: `turnstile verify HTTP ${res.status}`};
        }
        const data = (await res.json()) as {
            success?: boolean;
            "error-codes"?: string[];
        };
        if (data && data.success === true) return {ok: true};
        const codes = (data && data["error-codes"]) || [];
        return {
            ok: false,
            error:
                "turnstile verification failed" +
                (codes.length ? " (" + codes.join(", ") + ")" : "")
        };
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return {ok: false, error: "turnstile verify error: " + msg};
    }
}

// --- SDK lazy loader ------------------------------------------------------
// The SDK is CJS-only with quirky dynamic requires. Loading it inside the
// handler keeps any explosion from killing the entire function instance.

interface SdkBundle {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    PrivateKey: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    TransactionBuilder: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    FetchChain: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Apis: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    SdkChainConfig: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    WsChainConfig: any;
}

let sdkBundle: SdkBundle | null = null;
let initPromise: Promise<void> | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function pickFrom(mod: any, name: string): any {
    // ESM-wrapped CJS lands real exports on .default; double-check both spots.
    if (mod && mod[name] !== undefined) return mod[name];
    if (mod && mod.default && mod.default[name] !== undefined)
        return mod.default[name];
    return undefined;
}

async function loadSdk(): Promise<SdkBundle> {
    if (sdkBundle) return sdkBundle;
    const sdkMod = await import("@r-squared/rsquared-js");
    const wsMod = await import("@r-squared/rsquared-js-ws");
    const bundle: SdkBundle = {
        PrivateKey: pickFrom(sdkMod, "PrivateKey"),
        TransactionBuilder: pickFrom(sdkMod, "TransactionBuilder"),
        FetchChain: pickFrom(sdkMod, "FetchChain"),
        Apis: pickFrom(wsMod, "Apis"),
        SdkChainConfig: pickFrom(sdkMod, "ChainConfig"),
        WsChainConfig: pickFrom(wsMod, "ChainConfig")
    };
    if (!bundle.PrivateKey || !bundle.TransactionBuilder || !bundle.Apis) {
        throw new Error(
            "SDK load incomplete: " +
                JSON.stringify({
                    pk: !!bundle.PrivateKey,
                    tb: !!bundle.TransactionBuilder,
                    apis: !!bundle.Apis,
                    fc: !!bundle.FetchChain,
                    sdkKeys: Object.keys(sdkMod || {}).slice(0, 5),
                    sdkDefaultKeys: Object.keys(
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        ((sdkMod as any).default || {})
                    ).slice(0, 5),
                    wsKeys: Object.keys(wsMod || {}).slice(0, 5)
                })
        );
    }
    // Force RQRX prefix on both packages — the fork defaults to GPH otherwise.
    try {
        if (
            bundle.SdkChainConfig &&
            typeof bundle.SdkChainConfig.setPrefix === "function"
        ) {
            bundle.SdkChainConfig.setPrefix(CHAIN_PREFIX);
        }
    } catch {
        // ignore
    }
    try {
        if (
            bundle.WsChainConfig &&
            typeof bundle.WsChainConfig.setPrefix === "function"
        ) {
            bundle.WsChainConfig.setPrefix(CHAIN_PREFIX);
        }
    } catch {
        // ignore
    }
    sdkBundle = bundle;
    return bundle;
}

async function ensureConnected(): Promise<void> {
    const sdk = await loadSdk();
    if (initPromise) return initPromise;
    initPromise = (async () => {
        await sdk.Apis.instance(RQRX_NODE_URL, true).init_promise;
    })().catch(e => {
        initPromise = null;
        throw e;
    });
    return initPromise;
}

// --- Validation ----------------------------------------------------------

function validateName(name: string): string | null {
    if (!name) return "name is required";
    if (name.length < 3 || name.length > 63) return "name length out of range";
    if (!/^[a-z]/.test(name)) return "name must start with a letter";
    if (!/^[a-z0-9-]+$/.test(name)) return "name has invalid characters";
    if (name.endsWith("-")) return "name cannot end with a dash";
    if (name.includes("--")) return "name cannot contain consecutive dashes";
    if (!/[0-9-]/.test(name)) return "name must contain a digit or dash";
    return null;
}

function validatePub(k: string, label: string): string | null {
    if (!k || typeof k !== "string") return label + " is required";
    if (!k.startsWith(CHAIN_PREFIX))
        return label + " must start with " + CHAIN_PREFIX;
    if (k.length < 50 || k.length > 60) return label + " has wrong length";
    return null;
}

// --- Rate limiting --------------------------------------------------------

interface Bucket {
    count: number;
    resetAt: number;
}
const buckets = new Map<string, Bucket>();
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;

function rateLimit(ip: string): {ok: boolean; resetIn: number} {
    const now = Date.now();
    const b = buckets.get(ip);
    if (!b || b.resetAt < now) {
        buckets.set(ip, {count: 1, resetAt: now + WINDOW_MS});
        return {ok: true, resetIn: 0};
    }
    if (b.count >= MAX_PER_WINDOW) {
        return {ok: false, resetIn: Math.ceil((b.resetAt - now) / 1000)};
    }
    b.count += 1;
    return {ok: true, resetIn: 0};
}

// --- Handler --------------------------------------------------------------

export default async function handler(
    req: VercelReq,
    res: VercelRes
): Promise<void> {
    res.setHeader("Cache-Control", "no-store");

    if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
        res.setHeader(
            "Access-Control-Allow-Headers",
            "Content-Type, X-Extension-Key"
        );
        res.status(204).end();
        return;
    }
    res.setHeader("Access-Control-Allow-Origin", "*");

    if (req.method !== "POST") {
        res.status(405).json({ok: false, error: "method not allowed"});
        return;
    }

    if (!REGISTRAR_ACTIVE_WIF) {
        res.status(500).json({
            ok: false,
            error: "Registrar key not configured on server"
        });
        return;
    }

    const xff = req.headers["x-forwarded-for"];
    const ip = (Array.isArray(xff) ? xff[0] : xff || "anon")
        .split(",")[0]
        .trim();
    const rl = rateLimit(ip);
    if (!rl.ok) {
        res.status(429).json({
            ok: false,
            error: `rate limited; try again in ${rl.resetIn}s`
        });
        return;
    }

    // Vercel auto-parses JSON bodies when Content-Type is application/json.
    // Fall back to manual parse for safety.
    let body: Record<string, unknown> = {};
    try {
        if (req.body && typeof req.body === "object") {
            body = req.body as Record<string, unknown>;
        } else if (typeof req.body === "string" && req.body.length > 0) {
            body = JSON.parse(req.body);
        }
    } catch {
        res.status(400).json({ok: false, error: "invalid JSON body"});
        return;
    }

    const name = String(body.name || "").toLowerCase().trim();
    const owner_key = String(body.owner_key || "").trim();
    const active_key = String(body.active_key || "").trim();
    const memo_key = String(body.memo_key || active_key).trim();
    const turnstile_token = String(body.turnstile_token || "").trim();

    // Trusted-extension bypass for Turnstile. Pulled from either the
    // X-Extension-Key header (preferred) or the JSON body for environments
    // that strip custom headers.
    const headerKeyRaw = req.headers["x-extension-key"];
    const headerKey = Array.isArray(headerKeyRaw)
        ? headerKeyRaw[0] || ""
        : headerKeyRaw || "";
    const bodyKey = String(body.extension_key || "");
    const presentedKey = String(headerKey || bodyKey).trim();
    const isTrustedExtension =
        EXTENSION_KEY.length > 0 &&
        presentedKey.length > 0 &&
        constantTimeEqual(presentedKey, EXTENSION_KEY);

    for (const err of [
        validateName(name),
        validatePub(owner_key, "owner_key"),
        validatePub(active_key, "active_key"),
        validatePub(memo_key, "memo_key")
    ]) {
        if (err) {
            res.status(400).json({ok: false, error: err});
            return;
        }
    }

    // Cloudflare Turnstile bot-check. Fails closed when TURNSTILE_SECRET is
    // set. When the secret is absent, this is a no-op so the same build
    // works both before and after secret provisioning. Skipped entirely for
    // requests that present a valid EXTENSION_KEY.
    if (!isTrustedExtension) {
        const tsRes = await verifyTurnstile(turnstile_token, ip);
        if (!tsRes.ok) {
            res.status(403).json({
                ok: false,
                error: tsRes.error || "bot check failed"
            });
            return;
        }
    }

    try {
        const sdk = await loadSdk();
        await ensureConnected();

        // Reject name collisions early.
        const existing = await sdk
            .FetchChain("getAccount", name)
            .catch(() => null);
        if (existing && existing.get && existing.get("id")) {
            res.status(409).json({
                ok: false,
                error: "account name is already taken"
            });
            return;
        }

        const tr = new sdk.TransactionBuilder();
        tr.add_type_operation("account_create", {
            fee: {amount: 0, asset_id: "1.3.0"},
            registrar: REGISTRAR_ID,
            referrer: REGISTRAR_ID,
            referrer_percent: 0,
            name,
            owner: {
                weight_threshold: 1,
                account_auths: [],
                key_auths: [[owner_key, 1]],
                address_auths: []
            },
            active: {
                weight_threshold: 1,
                account_auths: [],
                key_auths: [[active_key, 1]],
                address_auths: []
            },
            options: {
                memo_key,
                voting_account: "1.2.5",
                num_witness: 0,
                num_committee: 0,
                votes: [],
                extensions: []
            },
            extensions: {}
        });

        await tr.set_required_fees();
        const priv = sdk.PrivateKey.fromWif(REGISTRAR_ACTIVE_WIF);
        const pubGPH = priv.toPublicKey().toPublicKeyString();
        tr.add_signer(priv, pubGPH);
        const broadcastResult = await tr.broadcast();

        let accountId: string | null = null;
        try {
            await new Promise(r => setTimeout(r, 1500));
            const created = await sdk.FetchChain("getAccount", name);
            accountId = created && created.get ? created.get("id") : null;
        } catch {
            // ignore — frontend will poll
        }

        const txId = Array.isArray(broadcastResult)
            ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (broadcastResult[0] as any)?.id
            : // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (broadcastResult as any)?.id;

        res.status(200).json({
            ok: true,
            name,
            account_id: accountId,
            tx_id: txId || null,
            registrar: REGISTRAR_NAME
        });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const safe = msg.length > 600 ? msg.slice(0, 600) + "…" : msg;
        res.status(500).json({ok: false, error: safe});
    }
}
