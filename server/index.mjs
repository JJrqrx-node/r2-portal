// R2DEX self-hosted server.
//
// Serves the production `dist/` static bundle and (optionally) the
// `/api/register` and `/api/probe` endpoints that the original Vercel
// deployment provides. No external HTTP framework — uses Node's built-in
// `http` module + the same `tsx` runtime that Vercel uses to load the
// TypeScript handlers.
//
// Run after `npm run build`:
//
//   node server/index.mjs                     # UI-only, port 8080
//   PORT=3000 ENABLE_REGISTRAR=1 node ...     # full portal + /api/register
//
// Env vars:
//   PORT                  default 8080
//   HOST                  default 0.0.0.0
//   DIST_DIR              default ./dist
//   ENABLE_REGISTRAR      "1" to enable POST /api/register (requires the
//                         REGISTRAR_* env vars consumed by api/register.ts)
//
// When ENABLE_REGISTRAR is unset the UI still loads; wallet-creation calls
// to /api/register get a 503 with a friendly explanation so forks without
// a funded registrar fall back cleanly instead of hanging.

import http from "node:http";
import {readFile, stat} from "node:fs/promises";
import {createReadStream} from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const DIST_DIR = path.resolve(ROOT, process.env.DIST_DIR || "dist");
const ENABLE_REGISTRAR = process.env.ENABLE_REGISTRAR === "1";

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".map": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".wasm": "application/wasm"
};

// ---------- Security headers (match vercel.json) -----------------------

const SECURITY_HEADERS = {
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Strict-Transport-Security":
        "max-age=63072000; includeSubDomains; preload",
    "Permissions-Policy":
        "geolocation=(), microphone=(), camera=(), payment=(), usb=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy":
        "default-src 'self'; " +
        "script-src 'self' 'unsafe-eval' https://challenges.cloudflare.com; " +
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
        "font-src 'self' https://fonts.gstatic.com data:; " +
        "img-src 'self' data: blob:; " +
        "connect-src 'self' wss://node01.rsquared.digital:8090 " +
        "wss://node02.rsquared.digital:8090 wss://node03.rsquared.digital:8090 " +
        "https://api.coingecko.com https://api.coinbase.com " +
        "https://challenges.cloudflare.com https://*.ingest.us.sentry.io " +
        "https://*.ingest.sentry.io https://ees-sta.rsquared.digital; " +
        "frame-src https://challenges.cloudflare.com; " +
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; " +
        "object-src 'none'; worker-src 'self' blob:; manifest-src 'self'; " +
        "upgrade-insecure-requests"
};

function applySecurityHeaders(res) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        res.setHeader(k, v);
    }
}

// ---------- Vercel-shape request/response adapter ----------------------
//
// The Vercel handlers in api/*.ts use a minimal interface (status/json/end/
// setHeader). We wrap the Node http response so the same handler code runs
// here unmodified.

function adaptResponse(res) {
    let statusCode = 200;
    return {
        status(code) {
            statusCode = code;
            res.statusCode = code;
            return this;
        },
        json(body) {
            res.statusCode = statusCode;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify(body));
        },
        setHeader(name, value) {
            res.setHeader(name, value);
        },
        end() {
            res.end();
        }
    };
}

async function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let data = "";
        req.on("data", (chunk) => {
            data += chunk;
            if (data.length > 1_000_000) {
                req.destroy();
                reject(new Error("Body too large"));
            }
        });
        req.on("end", () => {
            if (!data) return resolve({});
            try {
                resolve(JSON.parse(data));
            } catch {
                resolve({});
            }
        });
        req.on("error", reject);
    });
}

function adaptRequest(req, body) {
    const url = new URL(req.url, "http://localhost");
    const query = Object.fromEntries(url.searchParams);
    return {
        method: req.method,
        headers: req.headers,
        query,
        body
    };
}

// ---------- API: dynamic load of TS handlers via `tsx` -----------------
//
// Lazy-loaded so the server starts instantly when registrar is disabled.
let _registerHandler = null;
let _probeHandler = null;

async function loadHandlers() {
    if (!ENABLE_REGISTRAR) return;
    // tsx provides on-the-fly TypeScript loading via its ESM loader.
    // We import the .ts file directly; the loader compiles it in memory.
    // Users install tsx as a runtime dep (see package.json optionalDependencies).
    const tsxLoader = await import("tsx/esm/api").catch(() => null);
    if (!tsxLoader) {
        console.error(
            "[server] ENABLE_REGISTRAR=1 but `tsx` is not installed. " +
                "Run `npm install tsx` or set ENABLE_REGISTRAR=0."
        );
        process.exit(1);
    }
    const register = await tsxLoader.tsImport(
        path.join(ROOT, "api/register.ts"),
        import.meta.url
    );
    const probe = await tsxLoader.tsImport(
        path.join(ROOT, "api/probe.ts"),
        import.meta.url
    );
    _registerHandler = register.default || register.handler || register;
    _probeHandler = probe.default || probe.handler || probe;
    console.log("[server] /api/register and /api/probe enabled");
}

// ---------- Static file serving -----------------------------------------

async function serveStatic(req, res, urlPath) {
    // Strip leading slash; default to index.html for the root.
    let rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
    // Normalize and prevent path traversal.
    rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, "");
    let filePath = path.join(DIST_DIR, rel);

    if (!filePath.startsWith(DIST_DIR)) {
        res.statusCode = 403;
        res.end("Forbidden");
        return;
    }

    let s;
    try {
        s = await stat(filePath);
        if (s.isDirectory()) {
            filePath = path.join(filePath, "index.html");
            s = await stat(filePath);
        }
    } catch {
        // SPA fallback — serve index.html for any non-asset, non-api route.
        if (urlPath.startsWith("/assets/") || path.extname(urlPath)) {
            res.statusCode = 404;
            res.end("Not Found");
            return;
        }
        filePath = path.join(DIST_DIR, "index.html");
        try {
            s = await stat(filePath);
        } catch {
            res.statusCode = 500;
            res.end(
                "dist/index.html missing. Run `npm run build` before starting the server."
            );
            return;
        }
    }

    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || "application/octet-stream";
    res.setHeader("Content-Type", type);
    res.setHeader("Content-Length", String(s.size));

    // Long-cache versioned assets, no-cache HTML.
    if (urlPath.startsWith("/assets/")) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else if (ext === ".html") {
        res.setHeader("Cache-Control", "no-cache");
    }

    if (req.method === "HEAD") {
        res.end();
        return;
    }

    createReadStream(filePath).pipe(res);
}

// ---------- Router -----------------------------------------------------

async function router(req, res) {
    applySecurityHeaders(res);
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;

    // Healthcheck
    if (p === "/healthz" || p === "/health") {
        res.setHeader("Content-Type", "application/json");
        res.end(
            JSON.stringify({
                ok: true,
                registrar: ENABLE_REGISTRAR ? "enabled" : "disabled",
                node: process.version
            })
        );
        return;
    }

    // API routes
    if (p === "/api/register") {
        if (!ENABLE_REGISTRAR || !_registerHandler) {
            res.statusCode = 503;
            res.setHeader("Content-Type", "application/json");
            res.end(
                JSON.stringify({
                    ok: false,
                    error:
                        "registrar_disabled — this self-hosted build does not " +
                        "include a funded R-Squared registrar account. Use the " +
                        "public deployment at https://r2dex.io to create a " +
                        "wallet, or configure a registrar of your own. See " +
                        "BUILDING.md for details."
                })
            );
            return;
        }
        try {
            const body = await readJsonBody(req);
            const vreq = adaptRequest(req, body);
            const vres = adaptResponse(res);
            await _registerHandler(vreq, vres);
        } catch (err) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ok: false, error: String(err?.message || err)}));
        }
        return;
    }

    if (p === "/api/probe") {
        if (!ENABLE_REGISTRAR || !_probeHandler) {
            res.statusCode = 404;
            res.end();
            return;
        }
        try {
            const vreq = adaptRequest(req, {});
            const vres = adaptResponse(res);
            await _probeHandler(vreq, vres);
        } catch (err) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ok: false, error: String(err?.message || err)}));
        }
        return;
    }

    // Static
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.statusCode = 405;
        res.setHeader("Allow", "GET, HEAD");
        res.end("Method Not Allowed");
        return;
    }
    await serveStatic(req, res, p);
}

// ---------- Boot --------------------------------------------------------

async function main() {
    try {
        await stat(DIST_DIR);
    } catch {
        console.error(
            `[server] DIST_DIR not found: ${DIST_DIR}\n` +
                `Run \`npm run build\` first, or set DIST_DIR to your build output.`
        );
        process.exit(1);
    }

    await loadHandlers();

    const server = http.createServer((req, res) => {
        router(req, res).catch((err) => {
            console.error("[server] unhandled error:", err);
            if (!res.headersSent) {
                res.statusCode = 500;
                res.end("Internal Server Error");
            }
        });
    });

    server.listen(PORT, HOST, () => {
        const banner = ENABLE_REGISTRAR
            ? "UI + registrar API"
            : "UI only (UI-only mode — wallet creation will return 503)";
        console.log(`[server] R2DEX self-host running on http://${HOST}:${PORT}`);
        console.log(`[server] mode: ${banner}`);
        console.log(`[server] dist: ${DIST_DIR}`);
    });

    const shutdown = () => {
        console.log("\n[server] shutting down...");
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 5000).unref();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

main().catch((err) => {
    console.error("[server] fatal:", err);
    process.exit(1);
});
