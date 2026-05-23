# Security Policy

## Reporting a Vulnerability

If you believe you have found a security vulnerability in r2dex.io or this codebase, please report it **privately**. Do not open a public GitHub issue or pull request.

**Email:** rqquack@outlook.com

Please include:

- A clear description of the issue.
- Steps to reproduce, including any proof-of-concept code if applicable.
- The impact you believe the vulnerability could have (funds at risk, PII exposure, denial of service, etc.).
- Your name and a way to credit you in the fix announcement, if you would like credit.

We aim to acknowledge new reports within **3 business days** and to provide an initial severity assessment within **7 business days**.

## Scope

### In scope

- The r2dex.io portal source in this repository (`src/`, `api/`, build configuration).
- Production deployment at `https://r2dex.io`.
- The serverless registrar endpoint (`api/register.ts`).
- Wallet handling, transaction signing, and key derivation flows in this portal.
- The hidden ETH ↔ RQETH bridge UI surfaced inside this portal.

### Out of scope

- The R-Squared blockchain itself, its consensus, and node software (report upstream to the R-Squared project).
- The R-Squared EES bridge service (`ees-sta.rsquared.digital`) and its on-chain contracts on Ethereum (`0x4545a7aa…` deposit, `0x82a7a82b…` withdraw, `0xeD883828…` receiver). These are operated by R-Squared, not by us. Please report bridge contract / EES service issues to R-Squared directly.
- Third-party services we depend on but do not operate (Vercel platform, Cloudflare Turnstile, public Ethereum RPC providers).
- Theoretical timing side-channels in `elliptic` / `secp256k1` already documented in `SECURITY_AUDIT.md` and not exploitable in our usage.

## Coordinated Disclosure

We follow standard coordinated disclosure:

1. You report privately to rqquack@outlook.com.
2. We confirm the issue, develop a fix, and (where applicable) deploy it to production.
3. After the fix is live for a reasonable cool-down period, we publish a disclosure and credit the reporter (with their permission).

If a vulnerability is being actively exploited in the wild, we may disclose and patch on an accelerated timeline.

## Bug Bounty

A formal bug bounty program is not yet open. We may add one after the first external audit. In the meantime, serious reports may be acknowledged with a discretionary thank-you payment in Bitcoin at the maintainers' discretion.

## What we will not do

- We will not pursue legal action against good-faith security researchers who follow this policy.
- We will not require an NDA before discussing a report.
- We will not silently patch a vulnerability and pretend it never existed; serious issues receive a public post-mortem.

## Things you should not do

- Do not test against production with other people's funds. Use a small amount of your own ETH for any bridge testing — the bridge is open to all signed-in users and runs against R-Squared's EES contracts on Ethereum mainnet.
- Do not exfiltrate user data, even to demonstrate impact.
- Do not run denial-of-service tests against `r2dex.io`, the R-Squared nodes, or the EES service.

Thank you for helping keep r2dex.io and its users safe.
