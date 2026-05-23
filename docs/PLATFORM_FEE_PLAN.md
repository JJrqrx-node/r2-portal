# Platform Fee — Future Implementation Plan

**Status:** Deferred. Not implemented. Revisit once the bridge has real users.

This document captures the architecture and implementation plan for adding a platform fee to the ETH ↔ RQETH bridge. We are intentionally NOT shipping this yet — the first 10–100 users are worth more as feedback and word-of-mouth than as fee revenue. Build it when bridge usage justifies the friction.

---

## When to revisit

Trigger any ONE of these to start implementation:

- Bridge has > 50 unique users with at least one round-trip each.
- Bridge holds > $50k TVL at any single point.
- Daily bridge volume sustains > $5k for two weeks.
- Eternal Capitol begins charging for any other service (fee strategy becomes coherent).

---

## Decision: charge in RQRX, not ETH

Why RQRX-only:

- Both deposit and withdraw flows already touch the R-Squared chain, so adding a `transfer` op is free architecturally.
- 100 RQRX (≈ $1.30 at current price) is proportionate to a $30 minimum bridge.
- 0.001 ETH (≈ $3.40) is too high a flat fee against a $30 minimum.
- One asset to reconcile, one account to monitor.
- Aligns incentives: gives RQRX a recurring utility sink.

Rejected alternatives:

- **Skim ETH from the gross-up.** Breaks the "amount typed = amount received" invariant we explicitly shipped per user direction. Looks like a hidden fee even when labeled. Reverses course on a deliberate UX decision made 2026-05-23.
- **Two-signature ETH transfer alongside the HTLC.** Adds a click and gas without comparable revenue.
- **Skim RQETH from the bridge amount.** Same invariant problem; also makes refund accounting harder on stuck HTLCs.

---

## Architecture

### Treasury account

`jj-r2` (1.2.2002) — the existing registrar. Already monitored by the every-6-hour cron, already in our accounting flow. No new account needed.

### Deposit direction (ETH → RQETH)

User's R-Squared-side signed action in the deposit flow is the `htlc_redeem`. Bundle the platform fee transfer into that same atomic transaction:

```ts
// Inside redeemHtlc — extend to optionally include a platform fee transfer.
tr.add_type_operation("htlc_redeem", { /* existing */ });
if (platformFeeChain > 0) {
    tr.add_type_operation("transfer", {
        fee: {amount: 0, asset_id: rqrxAssetId},
        from: redeemerAccountId,
        to: TREASURY_ACCOUNT_ID,                 // "1.2.2002" (jj-r2)
        amount: {amount: platformFeeChain, asset_id: rqrxAssetId},
        extensions: []
    });
}
```

Zero added clicks for the user. Single atomic tx. If the user lacks the RQRX to pay the fee, the entire redeem reverts — which is acceptable because the 72h timelock auto-refund still saves them.

### Withdraw direction (RQETH → ETH)

The withdraw flow already builds an atomic tx with two ops (transfer fee + htlc_create). Add a third op:

```ts
// In createWithdrawTransferAndHtlc:
// op[0] transfer fee → EES (existing)
// op[1] htlc_create → EES (existing)
// op[2] transfer platform fee → treasury (NEW)
if (platformFeeChain > 0) {
    tr.add_type_operation("transfer", {
        fee: {amount: 0, asset_id: rqrxAssetId},
        from: fromAccountId,
        to: TREASURY_ACCOUNT_ID,
        amount: {amount: platformFeeChain, asset_id: rqrxAssetId},
        extensions: []
    });
}
```

Same property: zero added clicks.

### Configuration

Single source of truth in `src/lib/bridge/platformFee.ts`:

```ts
export const TREASURY_ACCOUNT_ID = "1.2.2002";   // jj-r2

// 50 RQRX in chain units (precision 5). Set to "0" to disable charging
// without removing the code path.
export const PLATFORM_FEE_RQRX_CHAIN = "0";       // "5000000" once enabled

// Allowlist exemption — testnet accounts never pay platform fee.
export const FEE_EXEMPT_ACCOUNTS = new Set(["jj-test3"]);
```

The UI reads this constant and renders a "Platform fee" line only when `PLATFORM_FEE_RQRX_CHAIN !== "0"`. Flipping the value is a one-line PR.

### UI changes

In `BridgePanel.tsx`, add a fee-breakdown line below the existing EES fee:

```
EES service fee:    0.006 ETH
Platform fee:       50 RQRX           ← new
```

Render only when fee is non-zero. Make it visually distinct from the EES fee (slightly muted, with a tooltip explaining it supports continued development).

---

## Rollout sequence (when we revisit)

1. Land the code path with `PLATFORM_FEE_RQRX_CHAIN = "0"` and the testnet exemption.
2. Verify end-to-end on `jj-test3` that the fee op is present in the atomic tx (even at zero, the structural change should be exercised).
3. Add a treasury dashboard page (admin-only, gated) showing accumulated fees.
4. Pre-announce the fee in any user-facing channel (Nostr, blog) with a 30-day grace period.
5. Flip the constant to `"5000000"` (50 RQRX).
6. Monitor for one week — watch for failed withdraws / redeems due to insufficient RQRX balance. If non-trivial, lower the fee or add a "max(0, balance - fee)" guard.
7. After two weeks of stable operation, post a transparency note showing accumulated fees and what they will be used for.

---

## Open questions to resolve at implementation time

- Final fee amount. 50 RQRX is a starting suggestion; benchmark against actual user volume and competitor fees at that point.
- Whether to charge on failed/refunded bridges. Default: no — only charge on successful completion. This means the deposit fee piggybacks on `htlc_redeem`, not on the initial deposit POST.
- Whether to surface accumulated treasury balance on a public page (transparency win vs. operational disclosure).
- Whether to denominate the fee in USD (price-adjusting RQRX amount at quote time) or keep it in raw RQRX (predictable but value drifts with price).

---

## Why we are NOT doing this now

- ~0 users. The first 10 users are worth more than $5/each.
- We need feedback loops on the bridge UX, not friction.
- Building the infrastructure now and leaving it dormant would be wasted code maintenance.
- The decision deserves a "we have data now" moment, not a guess.

When the trigger conditions above are met, come back to this document. The plan is here; the code change is roughly 30 minutes once we decide.
