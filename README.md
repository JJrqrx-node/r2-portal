# r2dex.io portal

The web portal for [r2dex.io](https://r2dex.io) — a non-custodial trading interface for the R-Squared chain and a hidden bridge for ETH ↔ RQETH.

This is a React + Vite + TypeScript application served as static files from Vercel, plus one serverless function (`api/register.ts`) that signs new-account `account_create` operations with a server-side registrar WIF.

## Status

Pre-audit. The codebase is being prepared for external review. See:

- `SECURITY_AUDIT.md` — self-audit notes
- `THREAT_MODEL.md` — trust boundaries and attacker model
- `SECURITY.md` — how to report a vulnerability

## Local development

### Prerequisites

- Node.js **20.x** or newer (Vite 8 + Rolldown require it).
- npm (comes with Node).

### Setup

```bash
git clone https://github.com/JJrqrx-node/r2-portal.git
cd r2-portal
npm install
```

### Run the dev server

```bash
npm run dev
```

The portal will be available at `http://localhost:5173`. It will connect to the live R-Squared mainnet WSS nodes by default — there is currently no testnet stub. Any signed-in R-Squared account can exercise the bridge flow against mainnet — there is no allowlist.

### Build for production

```bash
npm run build
```

Output lands in `dist/`. CI builds and uploads from a clean checkout so local artifacts are not deployed.

### Type-check and lint

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # eslint
```

Both must pass in CI before a PR can merge.

## Environment variables

Build-time (`VITE_` prefix is exposed to the client):

| Variable | Required | Purpose |
|---|---|---|
| `VITE_SENTRY_DSN` | No | If set, enables Sentry error reporting from the browser. |
| `VITE_TURNSTILE_SITE_KEY` | No | Cloudflare Turnstile site key for the registrar gating widget. |

Server-side (Vercel serverless function only — **never** exposed to the browser):

| Variable | Required | Purpose |
|---|---|---|
| `REGISTRAR_ACTIVE_WIF` | Yes (for prod registrar) | WIF of the `jj-r2` registrar account used to sign `account_create` ops. |
| `REGISTRAR_ID` | Yes | Numeric account id of the registrar (`1.2.2002`). |
| `REGISTRAR_NAME` | Yes | Account name string (`jj-r2`). |
| `TURNSTILE_SECRET` | No | Cloudflare Turnstile secret key; if set, `/api/register` requires a valid Turnstile token. |
| `RQRX_NODE_URL` | No | Default WSS URL for the serverless function's chain calls. Defaults to `wss://node03.rsquared.digital:8090`. |

A [`.env.example`](./.env.example) is committed; real env values live in Vercel only.

## Project layout

```
src/
  components/        React components (TradesPanel, OrderBook, BridgePanel, etc.)
  hooks/             Hooks (useMarket, useEthUsd, …)
  lib/
    chain.ts         R-Squared WSS client + chain helpers
    tx.ts            Transaction builders (transfer, limit order, HTLC, …)
    fill.ts          Order book fill math
    format.ts        Number / USD formatting
    bridge/
      eesClient.ts   EES HTTP API client (`/deposit`, `/withdraw`, `/settings`)
  main.tsx           Entry point, Sentry init
api/
  register.ts        Serverless function: signs and broadcasts account_create
vercel.json          Headers, rewrites
index.html
```

## Architecture notes

### Trade flow

1. User enters brain key → portal derives owner/active/memo keys in memory.
2. User signs in → encrypted brain key is persisted to localStorage (PBKDF2 + AES-GCM).
3. Limit order, transfer, and cancel ops are signed in-browser with the active WIF and broadcast directly over the WSS connection.
4. Lock or sign-out clears all in-memory key material.

### Bridge flow

The bridge tab is visible to any signed-in R-Squared account (no allowlist as of v0.1). See `THREAT_MODEL.md` §4.5 for the full trust model. The bridge is `alpha` — use small amounts first.

**Deposit (ETH → RQETH):**
1. Portal grosses up the user's typed ETH amount by the flat EES fee (0.006 ETH) so the user receives exactly what they typed in RQETH.
2. `POST /deposit` to EES with `{rsquaredAccount, hashLock}` returns a `sessionId`.
3. Portal builds a `newContract` call on the deposit contract with the grossed-up `msg.value`.
4. EES detects the on-chain HTLC and creates a matching one on R-Squared (`1.2.108` → user).
5. Portal polls the chain for the matching HTLC by hashlock and prompts the user to redeem with the preimage.

**Withdraw (RQETH → ETH):**
1. `POST /withdraw` to EES with typed decimal amounts (string) and a flat fee → returns a `sessionId`.
2. Portal builds **one atomic transaction** with `transfer` (fee → EES) + `htlc_create` (withdraw amount → EES). HTLC amount = withdraw amount only; fee is its own op.
3. EES creates the matching HTLC on the Ethereum withdraw contract.
4. Portal polls Ethereum logs and prompts the user to redeem with the preimage.

**Preimage handling.** The HTLC preimage lives only in tab memory. If the tab is closed before redemption, funds are recoverable only via the 72-hour HTLC timelock auto-refund. The portal warns the user explicitly. We do NOT persist the preimage because that would create a higher-value theft target than transient memory.

## Self-hosting

You can run the portal yourself — no Vercel required. The full build matrix (dev server, static `dist/`, Docker UI-only, Docker with self-host registrar), reproducible-build instructions, env vars, and troubleshooting are documented in [`BUILDING.md`](./BUILDING.md).

Quick start:

```bash
# UI-only (wallet sign-in, trading, bridge — no new-account creation)
docker compose up --build

# Full stack with self-hosted registrar (requires REGISTRAR_* env vars)
docker compose --profile registrar up --build
```

Open `http://localhost:8080`.

## Deployment

`main` is the deployed branch. CI runs on every push and PR. Production deploys are made via Vercel:

```bash
npx vercel deploy --prod --scope=eternalcapitol-8854s-projects
```

Custom domain alias to `r2dex.io` is configured in the Vercel dashboard. Self-hosters do not need Vercel — see [`BUILDING.md`](./BUILDING.md).

## Contributing

PRs welcome. Please:

- Open the PR against `main`.
- Make sure CI is green (typecheck, lint, build, audit).
- Include a description of the change and any security implications.
- For anything touching wallet handling, signing, or the bridge: please flag it in the PR description so maintainers know to review with extra care.

## License

MIT — see `LICENSE`.

## Security

See `SECURITY.md`. Please do not file public issues for security vulnerabilities.
