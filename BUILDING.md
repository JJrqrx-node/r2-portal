# Building R2DEX from source

R2DEX is a static React + Vite single-page app with two optional Node.js
serverless endpoints. This document covers every supported build path and the
matrix of features each one unlocks.

If you just want to try it without building anything, the public deployment
is live at [r2dex.io](https://r2dex.io). The instructions below are for
contributors, auditors, and anyone running their own deployment.

## Prerequisites

| Tool   | Version          | Why                                        |
| ------ | ---------------- | ------------------------------------------ |
| Node   | 20.x LTS or 22.x | Build toolchain (Vite, TypeScript, esbuild) |
| npm    | 10.x or newer    | Bundled with Node 20+                      |
| Git    | any              | Cloning the source                         |
| Docker | 24+ (optional)   | For the containerized self-host path       |

The repo includes an `.nvmrc` file. If you use `nvm`, run `nvm use` in the
project root to pin Node 20. If you use `asdf`, `mise`, or `volta`, point
them at the version in `.nvmrc`.

## Path 1 — Source build, run dev server

The fastest way to get a working portal pointed at the live R-Squared chain.

```bash
git clone https://github.com/JJrqrx-node/r2-portal.git
cd r2-portal
nvm use                 # or: nvm install 20
npm ci                  # reproducible install from package-lock.json
npm run dev             # hot-reload dev server on http://localhost:5173
```

The dev server talks to the live R-Squared nodes (node01/02/03.rsquared.digital).
You can sign in to existing wallets and place real orders. The "Create wallet"
flow will fail because it depends on the upstream registrar API — that's
covered in Path 3.

## Path 2 — Static production build

Produces a self-contained `dist/` directory you can deploy to any static
host (Vercel, Netlify, Cloudflare Pages, S3+CloudFront, a basic nginx).

```bash
npm ci
npm run build           # tsc -b && vite build → outputs dist/
```

The output is pure HTML/CSS/JS — no Node runtime needed to serve it.

### Verifying the build

```bash
npm run typecheck       # tsc --noEmit
npm run lint            # eslint .
ls -lh dist/            # ~2.5 MB JS + ~20 KB CSS
```

### Deploying the static bundle

Any of these work without modification:

- **Vercel**: `vercel deploy` (the included `vercel.json` configures rewrites,
  CSP, and the optional serverless functions in `api/`).
- **Netlify**: drag `dist/` into the dashboard or use the CLI. Add a SPA
  rewrite rule (everything → `/index.html`).
- **Cloudflare Pages**: connect the repo, set build command `npm run build`,
  output directory `dist`.
- **Nginx**: serve `dist/` with `try_files $uri $uri/ /index.html;` for SPA
  routing. Copy the security headers from `vercel.json` into your nginx
  config.

## Path 3 — Self-hosted with Docker (recommended for forks)

Bundles the static build plus a small Node.js server (`server/index.mjs`) that
serves the dist, applies the same security headers as the Vercel deployment,
and optionally hosts the `/api/register` and `/api/probe` endpoints. No
external HTTP framework — Node built-ins only.

### UI-only (no wallet creation)

```bash
docker compose up           # builds the image, starts on :8080
```

Browse to [http://localhost:8080](http://localhost:8080). Everything works
except "Create wallet" — that flow returns a friendly 503 explaining how
to enable the registrar.

### Full portal with your own registrar

A "registrar" is an R-Squared account with a small RQRX balance that pays
the on-chain registration fee for new users. Each new wallet you let users
create deducts ~1.93 RQRX net (after 80% lifetime cashback).

1. Generate a new R-Squared account (do not reuse `jj-r2` — it's the
   upstream registrar).
2. Fund it with at least a few hundred RQRX.
3. Copy `.env.example` to `.env` and fill in:
   - `REGISTRAR_ACTIVE_WIF` — active-authority WIF for your account
   - `REGISTRAR_ID` — its numeric id (e.g. `1.2.5000`)
   - `REGISTRAR_NAME` — its account name
   - `TURNSTILE_SECRET` (optional) — Cloudflare Turnstile secret for the
     server-side bot-check. The matching `VITE_TURNSTILE_SITE_KEY` is a
     build-time variable; rebuild after changing it.
4. Start with the registrar profile:

```bash
docker compose --profile registrar up
```

This brings up the container with `ENABLE_REGISTRAR=1`, dynamic-loading
`api/register.ts` and `api/probe.ts` via `tsx` at startup.

### Running the server without Docker

If you'd rather run on bare metal (PM2, systemd, a VPS):

```bash
npm ci
npm run build
ENABLE_REGISTRAR=1 \
REGISTRAR_ACTIVE_WIF=<your wif> \
REGISTRAR_ID=1.2.xxxx \
REGISTRAR_NAME=your-registrar \
node server/index.mjs
```

By default the server listens on port `8080`. Override with `PORT=...`.

### Healthcheck

The server exposes a JSON healthcheck at `GET /healthz`:

```json
{ "ok": true, "registrar": "enabled", "node": "v20.20.1" }
```

Useful for Kubernetes/ECS/Docker `HEALTHCHECK` directives.

## Build matrix

| Path                 | Wallet sign-in | Trading | Bridge | Create wallet |
| -------------------- | -------------- | ------- | ------ | ------------- |
| Dev (`npm run dev`)  | yes            | yes     | yes    | no (no registrar) |
| Static `dist/`       | yes            | yes     | yes    | no (no registrar) |
| Docker UI-only       | yes            | yes     | yes    | no (503 with explanation) |
| Docker `--profile registrar` | yes  | yes     | yes    | yes (uses your registrar) |

## Environment variables

See `.env.example` for the complete annotated list. Two important notes:

- Variables prefixed with `VITE_` are **build-time** and get baked into the
  client bundle. They are visible to anyone who loads the site. Things like
  the Cloudflare Turnstile site key live here (site keys are public by
  design).
- All other variables are **runtime, server-side only** and must never be
  exposed to the client. The `/api/register` and `/api/probe` endpoints are
  the only place these get read.

## Reproducible builds

The repo pins:

- Node major version via `.nvmrc` and `engines.node`
- Exact dependency tree via `package-lock.json`
- Vite output is deterministic given the same Node + npm versions

To verify a build matches a published release:

```bash
git checkout v0.2.0
nvm use
npm ci
npm run build
sha256sum dist/assets/*.js dist/assets/*.css
```

Compare against the hashes published in the release notes.

## Troubleshooting

**`npm ci` fails with `EBADENGINE`**: your Node version is below 20. Run
`nvm install 20` or upgrade your Node installation.

**Build succeeds but the page is blank**: check the browser console. Most
likely the CSP is blocking a CDN; either widen the CSP in `vercel.json` /
`server/index.mjs` or remove the offending dependency.

**Server starts but `/api/register` returns 503**: `ENABLE_REGISTRAR` is
unset. That's expected for UI-only deployments. Set it to `1` and provide
the `REGISTRAR_*` env vars to enable.

**Docker build is slow**: the multi-stage Dockerfile installs dev deps
during the build stage. The final image only ships production deps. Use
`--cache-from` and BuildKit to speed up rebuilds.

## Contributing back

See [CONTRIBUTING.md](./CONTRIBUTING.md). Pull requests should pass:

```bash
npm run typecheck
npm run lint
npm run build
```

CI runs these on every PR.
