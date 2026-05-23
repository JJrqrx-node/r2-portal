# Threat Model — r2dex.io Portal

This document describes the trust boundaries, attacker capabilities, and assumed mitigations for the r2dex.io portal codebase in this repository. It is intended for external auditors, security researchers, and contributors.

A separate document — `SECURITY_AUDIT.md` — captures the current state of the code against this threat model.

---

## 1. System overview

The portal is a single-page React/Vite application served as static files from Vercel at `https://r2dex.io`, plus one serverless function (`api/register.ts`) for new-account registration.

Two main user flows:

1. **Trade flow** — connect with a brain key, sign R-Squared limit orders client-side, broadcast over WebSocket to one of three hardcoded R-Squared nodes.
2. **Bridge flow** (open to all signed-in users as of v0.1, labeled `alpha`) — bridge ETH ↔ RQETH using R-Squared's external EES bridge service. The portal coordinates an HTLC on each side; **the EES bridge contracts on Ethereum and the EES backend itself are operated by R-Squared and are out of scope for this codebase**.

---

## 2. Trust boundaries

```
┌─────────────────────────────────────────────────────────────────┐
│  User's browser                                                  │
│   ┌──────────────────────────────────────────────────────────┐  │
│   │  r2dex.io portal (this repo)                              │  │
│   │   - Brain key entered by user                             │  │
│   │   - Encrypted at rest in localStorage (PBKDF2 + AES-GCM) │  │
│   │   - Active WIF derived in-memory only, never persisted   │  │
│   │   - HTLC preimage for bridge held in tab memory only     │  │
│   └──────────────────────────────────────────────────────────┘  │
└────────────────┬────────────────┬───────────────────────────────┘
                 │                │
       ┌─────────▼────┐  ┌────────▼──────────────────────────┐
       │  Vercel       │  │  R-Squared WSS nodes              │
       │  static + api │  │  node01/02/03.rsquared.digital    │
       │  (us)         │  │  (NOT us — R-Squared operates)   │
       └───────┬──────┘  └─────────────┬─────────────────────┘
               │                       │
       ┌───────▼──────────────────────▼─────────────────────┐
       │  EES bridge service   ees-sta.rsquared.digital     │
       │  (NOT us — R-Squared operates)                      │
       └─────────────┬──────────────────────────────────────┘
                     │
       ┌─────────────▼──────────────────────────────────────┐
       │  Ethereum HTLC contracts                            │
       │  0x4545a7aa… (deposit) 0x82a7a82b… (withdraw)      │
       │  (NOT us — R-Squared deployed and operates)        │
       └────────────────────────────────────────────────────┘
```

**Trusted by this codebase:**

- The user's own browser environment (we cannot defend against a compromised browser).
- The cryptographic primitives in WebCrypto, `@noble/secp256k1`, and `viem`.
- Vercel as the static host and serverless platform.
- The R-Squared WSS nodes (the chain itself).
- The EES bridge service and its on-chain contracts.

**NOT trusted:**

- Network paths between the browser and any of the above (mitigated by TLS, WSS, and pinned chain ID).
- DNS resolution (mitigated by hardcoding the three R-Squared node URLs in the source).
- Browser extensions injecting content (mitigated by CSP — see `index.html` and the Sentry beforeSend filter).
- Public Ethereum RPC providers used for read-only event polling (treated as untrusted; we cross-verify with multiple providers).

---

## 3. Assets and what we protect

| Asset | Where it lives | Loss scenario |
|---|---|---|
| User's brain key | Browser localStorage, AES-GCM encrypted | Drained account if both ciphertext + passphrase leak |
| Active WIF (derived) | Tab memory only | Same as above; never persisted |
| HTLC preimage (bridge) | Tab memory only, in-flight bridge session | User cannot redeem the matching HTLC; funds locked until 72h timelock expires and auto-refunds |
| Registrar active WIF | Vercel server-side env (`REGISTRAR_ACTIVE_WIF`) | Attacker can create accounts on the chain using the registrar; chain-level fees rate-limit blast radius |
| `TURNSTILE_SECRET` | Vercel server-side env | Bypasses anti-bot gating on `api/register.ts` |

User funds on the R-Squared chain and on Ethereum are protected by chain consensus, not by this portal. Our responsibility is to ensure the portal cannot be tricked into signing the wrong transaction.

---

## 4. Attacker capabilities considered

### 4.1 Remote network attacker (no user interaction)

- Can MITM TLS only if a CA is compromised.
- Cannot influence what the portal connects to (URLs are hardcoded).
- Cannot reach the registrar WIF (server-side only, never in browser).

**Mitigations**: hardcoded WSS endpoints, hardcoded chain ID, TLS, HSTS.

### 4.2 Malicious web page or browser extension

- Can read DOM and intercept network on `r2dex.io` only if loaded same-origin (extension content scripts can).
- Can inject scripts if CSP is too permissive.

**Mitigations**: strict CSP (`script-src 'self'` plus pinned Turnstile origin), `frame-ancestors 'none'`, no inline scripts, Sentry `beforeSend` rejects events from non-`/assets/` script frames (filters out extension noise).

### 4.3 Compromised dependency

- A malicious version of `@r-squared/rsquared-js`, `viem`, `@noble/*`, or any direct dep could exfiltrate keys.

**Mitigations**: `package-lock.json` committed, `npm audit` enforced in CI (see §6), Sentry catches anomalous outbound calls. Future: SRI on any CDN-loaded asset (currently only Google Fonts, no JS from CDN).

### 4.4 Compromised maintainer account / repo

- An attacker with push access to `main` could push a malicious build.

**Mitigations**: branch protection on `main` (require PR review + CI passing); deploy from `main` only; deletion of long-lived PATs in favor of session-scoped connector auth.

### 4.5 R-Squared EES service compromise

- Out of scope for this codebase, but worth documenting: if EES is compromised, an attacker could mirror HTLCs that drain the bridge's collateral. The portal would faithfully show the user that their bridge attempt has not completed.

**Mitigations within this codebase**:
- Portal pins the deposit/withdraw contract addresses, the receiver address, and the EES R-Squared account ID.
- Portal verifies the matching HTLC on the destination chain before instructing the user to redeem.
- 72-hour timelock ensures user can always refund if EES never mirrors.

### 4.6 Tab closure during in-flight bridge

- The HTLC preimage lives in tab memory. If the user closes the tab before redeeming the matching HTLC, the secret is lost.

**Mitigations**:
- The bridge UI explicitly warns the user to keep the tab open until redemption completes.
- 72-hour HTLC timelock guarantees an automatic refund path even if the secret is permanently lost.
- We do NOT persist the preimage to disk because that would create a more attractive theft target than transient memory.

---

## 5. Out of scope

The following are explicitly not threats this codebase tries to defend against:

- Physical compromise of the user's device.
- The user voluntarily entering their brain key into an unrelated phishing site that imitates r2dex.io.
- Side-channel attacks against the user's CPU (Spectre etc.) that read browser memory.
- Sybil attacks on the R-Squared chain consensus.
- Censorship by Ethereum block builders.

---

## 6. Assumed mitigations (verified in CI or by audit)

- `npm audit --omit=dev` runs in CI; the audit doc explains why current advisories are non-exploitable.
- TypeScript strict mode + ESLint enforced in CI.
- No `eval`, `Function`, `innerHTML`, or `dangerouslySetInnerHTML` calls in `src/` (grep-enforced; CI will fail if introduced).
- No `.env` files committed (gitignored, history-scrubbed).
- All third-party scripts loaded via `<script src=…>` with `'self'`-scoped CSP only — no inline scripts, no CDN script loads.

---

## 7. Known limitations

These are not exploitable today but are tracked as low-severity follow-ups in `SECURITY_AUDIT.md`:

- Memo encryption is not yet wired up (no UI exposes memos).
- Per-IP rate limit on `api/register.ts` is in-memory; cold lambdas reset state.
- IPFS / S3 / protobufjs CVEs in transitive deps remain in the bundle as dead code; not reachable but increase bundle size.

---

*Maintainers: see `SECURITY.md` for how to report a new threat. Auditors: this document is paired with `SECURITY_AUDIT.md`, which is the line-by-line evidence that current code matches this threat model.*
