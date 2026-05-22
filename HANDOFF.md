# R-Squared DEX Portal — Handoff

A cleaner, USD-aware front-end for the R-Squared DEX (RQRX / RQETH market).
Built as an anonymous side project — no analytics, no personal identifiers,
no telemetry. Pure client-side; the only network egress is to public
R-Squared WebSocket nodes and CoinGecko for ETH/USD.

## Live deploy

The deployed site is shown in this conversation as a component. Re-deploy
in place by running `pplx-tool deploy_website` again with the same
`project_path` (`/home/user/workspace/rqrx-portal/dist`).

## Feature set

### Market view
- Live ticker (price, 24h change, base/quote volume) with USD overlay.
- Candlestick chart (lightweight-charts) with 1m / 5m / 1h / 1d buckets.
  Prices auto-converted to USD when ETH/USD is available.
- Order book with bid/ask depth bars and per-row USD price for RQRX.
- Recent trades panel with inferred side, size, time, and USD overlay.
- WebSocket subscription via `subscribe_to_market`, debounced refresh on
  every fill / book delta. 15s polling safety net.

### Wallet
- Import an existing R-Squared account by **name + password**. Keys are
  derived locally using the BitShares-compatible scheme
  (`PrivateKey.fromSeed(name + role + password)`).
- Sanity check: derived `active` or `owner` pubkey must match an on-chain
  authority before saving — wrong password is rejected immediately.
- WIFs are encrypted with **AES-GCM** under a **PBKDF2-SHA256** key
  (250 000 iterations, 16-byte salt, 12-byte IV) and stored in
  IndexedDB. The plaintext only ever exists in memory after unlock.
- Lock / forget controls; unlock dropdown lists stored accounts.
- Password is never sent over the network.

### Trading
- Balances panel: native amounts + USD subtitle + USD total.
- Open orders panel: side, price, amount, total, USD per-unit price,
  one-click cancel (signs `limit_order_cancel` with the active key).
- Buy / sell limit form: price + amount, live USD preview of total, sane
  defaults from the current ticker. Signs `limit_order_create`,
  broadcasts via `network_api.broadcast_transaction`.
- 30-day expiration default.

### Bridge
- The EES bridge (RQETH ↔ ETH) requires a backend that issues
  account-specific deposit addresses. The bridge panel surfaces this
  context and links to the canonical R-Squared bridge UI rather than
  re-implementing it client-side — keeps the side project anonymous.

### Settings
- Node switcher (`node01..03.rsquared.digital:8090`) with reconnect.
- ETH/USD source indicator.

## Architecture

```
src/
  lib/
    chain.ts      — Apis wrapper: connect, lookups, ticker/book/history,
                    subscribe_to_market, full account, broadcast
    wallet.ts     — IndexedDB storage, key derivation, AES-GCM encrypt /
                    decrypt, in-memory unlock session w/ listeners
    tx.ts         — limit_order_create / cancel, chain unit helpers
    format.ts     — BigNumber-safe formatters (price/amount/USD/percent)
    hash.ts       — sha256 helper
  hooks/
    useMarket.ts        — live snapshot (ticker + book + trades) via
                          WebSocket subscription, debounced
    useCandles.ts       — market history → OHLC for lightweight-charts
    useEthPrice.ts      — CoinGecko ETH/USD, 30s poll
    useWallet.ts        — wallet store binding for React
    useAccountData.ts   — get_full_accounts, 4s poll
  components/
    MarketHeader  · OrderBook  · CandleChart  · TradesPanel
    LoginPanel    · BalancesPanel · OpenOrdersPanel · TradeForm
    SettingsPanel · BridgePanel   · StatusBar
  App.tsx         — 3-column layout (left: wallet/balances/orders,
                    center: chart + trade, right: book + trades)
```

### Chain facts cemented in code
- Chain ID `a89f8a1cd2a699e5c521b87cc6210198ed0aad9e2a483322c6db2c391b278f64`
- RQRX = `1.3.0`, precision 5 (native)
- RQETH = `1.3.1`, precision 8 (wrapped ETH 1:1)
- Ticker `latest` is RQRX per RQETH (base/quote)
- 1 RQETH ≈ 142 857 RQRX ≈ $2 117 (varies with ETH/USD)

### Stack
- Vite 8 + React 19 + TypeScript
- Tailwind v3 (dark, gold accent)
- `@r-squared/rsquared-js`, `@r-squared/rsquared-js-ws`
- `lightweight-charts` v5
- `bignumber.js` for all price math
- `vite-plugin-node-polyfills` for Buffer/process/etc. required by SDK

### Build & deploy
```bash
cd /home/user/workspace/rqrx-portal
npx tsc -b           # typecheck
npx vite build       # production bundle → dist/
# then deploy from /home/user/workspace/rqrx-portal/dist
```

## Security model

- All keys derived in-browser. Nothing key-bearing is ever transmitted.
- WIFs encrypted at rest in IndexedDB with PBKDF2(250k) + AES-GCM(256).
- Unlock loads plaintext WIFs to a module-level variable; locking clears
  the reference. (Caveat: any malicious script injected into this same
  origin could read them — same trade-off as every BitShares-family
  web wallet.)
- No third-party analytics, no Sentry, no Vercel logs. CoinGecko is the
  only external HTTP dependency, used only for the ETH/USD overlay.

## What's intentionally **not** here

- Account creation (faucet) — would require a backend or a referral key.
- Memo encryption / transfers — out of scope for a trading UI.
- Bridge deposit address issuance — needs the EES backend; we link out
  rather than spoof it.
- More markets — only RQRX/RQETH for now; the engine supports any pair
  but the UI is single-market by design.

## Next iterations (if you want to push further)
1. **Pair selector** — drop in a market list panel; the chain functions
   already accept any base/quote symbols.
2. **Chart overlays** — moving averages, RSI; lightweight-charts supports
   them natively.
3. **Account creation** — wire to the EES `register` endpoint or to a
   faucet for new accounts.
4. **Memo decryption** for on-chain transfer history.
5. **PWA install** — already a single-page app; just needs a manifest.
