# R2 Portal

A cleaner, USD-aware front-end for the R-Squared DEX (RQRX / RQETH market).
100% client-side — no backend, no analytics, no tracking. Talks directly to
the public R-Squared WebSocket nodes plus CoinGecko for ETH/USD overlay.

## Stack

- Vite 8 + React 19 + TypeScript
- Tailwind v3 (dark theme, gold accent)
- `@r-squared/rsquared-js` + `@r-squared/rsquared-js-ws`
- `lightweight-charts` v5
- `bignumber.js` for all price math

## Local development

```bash
npm install
npm run dev      # http://localhost:5173
```

## Production build

```bash
npm run build    # → dist/
npm run preview  # serve dist/ locally for a sanity check
```

## Deploy (Vercel)

This repo is pre-configured for Vercel via `vercel.json`:

- Build command: `npm run build`
- Output directory: `dist`
- SPA rewrite: all paths fall through to `index.html`
- Security headers: `X-Robots-Tag: noindex, nofollow`, no-referrer, no-sniff, DENY framing
- Long-cache `/assets/*` (Vite emits hashed filenames)

To deploy:

1. Push this repo to GitHub.
2. In Vercel, "Add New… → Project", import the repo. Defaults from
   `vercel.json` will be applied automatically — no env vars needed.
3. First deploy builds in ~60 seconds; subsequent pushes redeploy automatically.

## Security notes

- All wallet keys are derived in-browser using the BitShares-compatible
  scheme and encrypted with PBKDF2(250k) + AES-GCM(256) before being stored
  in IndexedDB. Passwords are never transmitted.
- The site sets `noindex` via both meta tag and HTTP header.
- There are zero third-party scripts. The only network egress is to
  `*.rsquared.digital:8090` (WebSocket) and `api.coingecko.com` (ETH/USD).

See `HANDOFF.md` for a full feature + architecture rundown.
