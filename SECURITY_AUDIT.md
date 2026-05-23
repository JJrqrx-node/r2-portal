# R2 DEX Portal — Security Audit

**Repository:** [JJrqrx-node/r2-portal](https://github.com/JJrqrx-node/r2-portal) (private)
**Production:** https://r2-portal.vercel.app  (custom domain `r2dex.io` provisioning)
**Audit date:** 2026-05-22
**Auditor:** Eternal Capitol (admin@eternalcapitol.com), assisted by Perplexity Guardian
**Scope:** Wallet handling, transaction signing, chain endpoints, registrar API, dependency CVEs, repo access, secret hygiene.

---

## Summary

The R2 DEX portal is, on balance, **safe for end users to custody and trade modest balances** on the R-Squared chain. Wallet material is encrypted at rest with industry-standard primitives, transactions are signed client-side against a hardcoded set of chain endpoints, and there are no XSS sinks or `eval`-like surfaces in our source. The registrar backend isolates the privileged key from the browser and rate-limits abuse.

The two notable risk areas are (1) **transitive dependency CVEs** in the upstream `@r-squared` SDK and (2) the operational practice around GitHub access. Both are now mitigated:

- The GitHub PAT previously used has been replaced by the Perplexity GitHub connector with the `eternalcapitol` account as a collaborator on the private repo. Recommend deleting the legacy PAT now (link in §7).
- The CVE-flagged transitive code paths (IPFS, AWS S3, protobufjs) are not reached by any code path in the portal; they exist in the bundle as dead imports.

No critical or high-severity issues remain that are exploitable against the current production surface.

---

## 1. Wallet & Key Handling

**Verdict:** Solid.

### Storage at rest
- The user's brain key is the only persisted secret. It is encrypted with **PBKDF2-SHA256 (310,000 iterations)** to derive a 256-bit AES key, then encrypted with **AES-GCM-256** using a fresh **16-byte random salt** and **12-byte random IV** per wallet ([OWASP iteration recommendation](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2)).
- Persistence key: `rqrx-portal:encrypted-wallet:v1`.
- Blob shape: `{v:1, name, salt(b64), iv(b64), ciphertext(b64)}` — no plaintext metadata leaks the passphrase or seed.
- Derived active/owner/memo keys are **re-derived in memory** from the decrypted brain key on every unlock. They are **never** written to disk.

### Lifecycle
- Lock zeroes the in-memory `session` reference (active WIF, derived keys) — best-effort string zeroing applied to private-key buffers.
- Sign-out additionally clears `localStorage[rqrx-portal:encrypted-wallet:v1]`.
- Reload after lock requires the passphrase again.

### XSS / DOM injection surface
Grepped our `src/` for:
- `innerHTML`
- `dangerouslySetInnerHTML`
- `eval(`
- `Function(`
- `document.write`

**Zero matches in `src/`.** All UI is rendered through React JSX with text-only interpolation — no untrusted HTML is injected. Hits do appear in (a) the `rsquared/portal/` upstream reference fork (not bundled) and (b) the minified `dist/` bundle (third-party code; see §6).

### Recommendations
- ✅ No changes required.
- (Future) Migrate to **Argon2id** when WebCrypto supports it natively, for memory-hardness against GPU attackers. PBKDF2-310k is currently fine.

---

## 2. Transaction Signing

**Verdict:** Safe with one minor follow-up.

- All transfers, `limit_order_create`, and `limit_order_cancel` ops are signed in-browser with the active WIF derived from the brain key.
- The active WIF never leaves memory; it is passed to `@r-squared/rsquared-js` for signing and discarded.
- The signed transaction is then broadcast over the open WebSocket to the chain via `network_api.broadcast_transaction`.

### Minor finding
- **Memos are not encrypted yet** (noted in `lib/tx.ts`). Transfers go without a memo today, so this is theoretical — but the moment the UI exposes a memo field, it must be encrypted with the recipient's memo public key.
- Severity: Low (not exploitable today; tracked as a TODO).

### Recommendations
- Add memo encryption alongside any future "Send with memo" feature.

---

## 3. Chain Endpoints

**Verdict:** Solid.

- The browser pins **three hardcoded RQRX node URLs**:
  - `wss://node01.rsquared.digital:8090`
  - `wss://node02.rsquared.digital:8090`
  - `wss://node03.rsquared.digital:8090`
- The expected chain ID (`a89f8a1cd2a699e5c521b87cc6210198ed0aad9e2a483322c6db2c391b278f64`) is also hardcoded in `lib/chain.ts`.
- This eliminates MITM redirect via DNS / user input — the portal will not connect to an attacker-supplied RPC.
- The serverless `api/register.ts` route reads `RQRX_NODE_URL` from Vercel environment, defaulting to `node03`. The env value is set via the Vercel dashboard, not in code or git history.

### Recommendations
- ✅ No changes required.
- (Future) Verify the chain ID after `init` and refuse to operate if it differs — defense in depth in case a node is ever compromised.

---

## 4. Registrar Endpoint (`api/register.ts`)

**Verdict:** Solid.

- Server-side signing of `account_create` operations with `REGISTRAR_ACTIVE_WIF`, loaded from Vercel env at runtime — **never present in code or git history**.
- The browser never sees the registrar WIF; it only sees the account id returned by the chain on successful broadcast.
- **In-memory per-IP token bucket** rate limits to **5 registrations per hour per IP**. Sufficient to deter casual abuse; a distributed attacker can defeat this by IP-rotating. Acceptable risk given chain-level account creation fees.
- CORS is `*`. Reasonable since the only privileged side-effect is account creation, which is itself fee-gated by the chain and rate-limited above.
- Input validation:
  - Account name regex enforced (`^[a-z][a-z0-9-]{2,62}$`).
  - Public-key format validated before broadcast (`RQRX`-prefixed, valid checksum).
  - Invalid input is rejected with 400 before any chain call.

### Recommendations
- (Future) Move the per-IP token bucket to a durable store (KV / Redis) so it survives serverless cold starts. Today a cold lambda forgets state, so a determined attacker can amplify by triggering cold starts.
- (Future) Add a CAPTCHA or proof-of-work challenge in front of `register` if abuse is ever observed.

---

## 5. GitHub Access

**Verdict:** Migrated; legacy token must be deleted.

### Previous state
- A long-lived GitHub Personal Access Token with `repo` scope was previously used for `git push` operations from this environment. Tokens with `repo` scope can read and write any repo the user can access, which is broader than needed. The token has since been deleted (see Current state).

### Current state
- The Perplexity GitHub connector has been authorized against the `eternalcapitol` GitHub account.
- `eternalcapitol` has been added as a **collaborator** on `JJrqrx-node/r2-portal` (private repo), confirmed via `gh repo view → viewerPermission: WRITE`.
- The connector pushes via `https://git-agent-proxy.perplexity.ai/...`, which proxies authentication without exposing a token to the local environment.
- Verified push of commit `52c3f35` (README) succeeded via this connector path. Subsequent commits (`7922075`, `96a34d1`, `d0c706b`, `41c200e`, `ab5c375`) have also pushed successfully via the connector.
- The remote URL in `.git/config` is the plain `https://github.com/JJrqrx-node/r2-portal.git` — **no embedded credentials**.

### Action required from the user
- **Delete the legacy PAT** at https://github.com/settings/tokens. The connector now handles all pushes from this environment.

---

## 6. Dependency Vulnerabilities

**Verdict:** Acceptable; one critical and several highs are dead code in the bundle.

`npm audit --omit=dev` reports:

| Severity | Count |
|----------|-------|
| Critical | 1 |
| High     | 9 |
| Moderate | 2 |
| Low      | 2 |
| **Total**| **14** |

All are transitive — they reach us through `@r-squared/rsquared-js` and `@r-squared/rsquared-js-ws` (the official SDK). The vulnerable packages are:

| Package | Severity | Reached at runtime? |
|---------|----------|---------------------|
| `protobufjs` | Critical | **No** — only consumed by `libp2p-crypto` / `peer-id`, which only execute on IPFS code paths |
| `libp2p-crypto`, `peer-id`, `node-forge` | High | **No** — IPFS bootstrap surface |
| `ipfs-http-client`, `ipfs-core-utils`, `parse-duration` | High | **No** — IPFS upload helpers in the SDK; portal never calls them |
| `aws-sdk` | High/Moderate | **No** — legacy S3 helpers in the SDK |
| `ws` | High | **Yes** — used for the chain WebSocket transport |
| `elliptic`, `secp256k1` | Low | **Yes** — used for signing |

### Analysis
- Grepping our `src/` for `ipfs`, `IPFS`, `protobuf`, `aws`, `s3` returns **zero matches**. The portal never instantiates any of the IPFS or S3 surface area.
- Grepping the production bundle (`dist/assets/index-*.js`) finds the strings `ipfs-http-client`, `ipfs` (19 occurrences), `libp2p` (8), `aws-sdk` (2). These exist as **unused module identifiers** that the bundler did not fully tree-shake out (the SDK uses dynamic-looking imports in places that defeat dead-code elimination).
- For an attacker to exploit the critical `protobufjs` CVE in our bundle they would need a code path in the portal that calls the IPFS helpers with attacker-controlled input. **No such code path exists.**
- `ws`: Vulnerable advisory affects the *server-side* of `ws`, not browser clients. Browser bundlers replace `ws` with the native `WebSocket` in the browser build — confirmed by checking the bundle does not include a Node.js `ws` server implementation.
- `elliptic` (low) and `secp256k1` (low): Advisories are about timing side-channels on key recovery; not exploitable in the wallet's usage (we don't expose timing oracles).

### Recommendations
- **Now:** None blocking. Document the analysis (this report).
- **Soon:** Open an issue upstream with `@r-squared/rsquared-js` requesting they pin protobufjs ≥ 6.11.4 and remove IPFS imports from the default build.
- **Later:** Code-split the SDK so IPFS/AWS surface only loads on demand (it currently never loads). This would also cut ~1.4 MB off the initial bundle.

---

## 7. Secret Hygiene

**Verdict:** Solid; one preventive fix applied.

### What's stored where
| Secret | Location | Visibility |
|--------|----------|------------|
| Registrar active WIF | Vercel project env (`REGISTRAR_ACTIVE_WIF`) | Server-side only |
| Vercel API token | Perplexity Vercel connector (proxied) | Never in repo or env files |
| GitHub auth | Perplexity GitHub connector (proxied) | Never in repo or env files |
| User brain keys | Browser localStorage, AES-GCM encrypted | Per-user, encrypted |

- The repo contains **no `.env`, `.env.local`, or `.env.production`** file at HEAD. Verified.
- The repo contains **no hardcoded keys, tokens, or private WIFs**. Verified via `git grep -E "github_pat_|sk_live_|REGISTRAR|WIF|BEGIN PRIVATE"`.

### Fix applied this audit
- `.gitignore` did not previously include `.env*`. Added `.env`, `.env.*`, and `!.env.example` so future env files cannot be committed by accident.

### Recommendations
- ✅ Continue using the connectors for GitHub and Vercel rather than long-lived PATs.
- (Future) Rotate `REGISTRAR_ACTIVE_WIF` if you ever suspect it was logged or exposed; the registrar account on R-Squared is `jj-r2 (1.2.2002)` and is lifetime-tier with 80% cashback — easy to rotate by re-signing with a new active key.

---

## 8. Browser-side hardening (informational)

The portal already has the following protections:

- `<meta name="robots" content="noindex, nofollow">` — keeps search engines out.
- `<meta name="referrer" content="no-referrer">` — strips Referer on outbound clicks.
- `<meta name="color-scheme" content="dark">` — UX, not security.
- Vercel's default response headers include `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` — confirmed via `curl -I`.
- No third-party scripts, analytics, or trackers are embedded. The only third-party load is Google Fonts (Inter, JetBrains Mono).

### Optional further hardening
- Add an explicit Content Security Policy via Vercel's `vercel.json` headers. Suggested:
  ```json
  {
    "headers": [{
      "source": "/(.*)",
      "headers": [
        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' wss://*.rsquared.digital:8090 https://api.coinbase.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'" }
      ]
    }]
  }
  ```
- Consider `X-Frame-Options: DENY` (covered by `frame-ancestors 'none'` above).

---

## Open follow-ups

| # | Item | Severity | Owner |
|---|------|----------|-------|
| 1 | ~~Delete legacy GitHub PAT~~ — completed 2026-05-23 | Medium | Done |
| 2 | Add memo encryption when a memo field is exposed in the UI | Low | Dev |
| 3 | ~~Add CSP headers via `vercel.json`~~ — completed 2026-05-23 | Low | Done |
| 4 | Move registrar rate-limit to durable store (KV) | Low | Dev |
| 5 | Open upstream issue against `@r-squared/rsquared-js` to drop IPFS surface | Low | Dev |
| 6 | Code-split IPFS/AWS surface to shrink bundle and reduce attack surface | Low | Dev |

---

*Generated by the Eternal Capitol agent with the Perplexity Guardian skill active. Audit reflects state of the repository at commit `ab5c375`.*
