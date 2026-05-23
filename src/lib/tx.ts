// Transaction building, signing, broadcasting.

import {PrivateKey, TransactionBuilder} from "@r-squared/rsquared-js";
import {fromHex} from "./bridge/secret";
import {getAccount} from "./chain";

export interface LimitOrderParams {
    sellerAccountId: string;          // "1.2.x"
    amountToSell: {asset_id: string; amount: string}; // in chain units
    minToReceive: {asset_id: string; amount: string};
    feeAssetId: string;
    expirationISO: string;            // e.g. "2026-05-23T12:00:00"
    fillOrKill?: boolean;
    activeWif: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createLimitOrder(p: LimitOrderParams): Promise<any> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr: any = new TransactionBuilder();
    tr.add_type_operation("limit_order_create", {
        fee: {amount: 0, asset_id: p.feeAssetId},
        seller: p.sellerAccountId,
        amount_to_sell: p.amountToSell,
        min_to_receive: p.minToReceive,
        expiration: p.expirationISO,
        fill_or_kill: !!p.fillOrKill,
        extensions: []
    });
    await tr.set_required_fees();
    await tr.update_head_block();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const priv: any = PrivateKey.fromWif(p.activeWif);
    tr.add_signer(priv, priv.toPublicKey().toPublicKeyString());
    await tr.broadcast();
    return tr;
}

export interface CancelOrderParams {
    feePayingAccountId: string;
    orderId: string;     // "1.7.x"
    feeAssetId: string;
    activeWif: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function cancelLimitOrder(p: CancelOrderParams): Promise<any> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr: any = new TransactionBuilder();
    tr.add_type_operation("limit_order_cancel", {
        fee: {amount: 0, asset_id: p.feeAssetId},
        fee_paying_account: p.feePayingAccountId,
        order: p.orderId,
        extensions: []
    });
    await tr.set_required_fees();
    await tr.update_head_block();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const priv: any = PrivateKey.fromWif(p.activeWif);
    tr.add_signer(priv, priv.toPublicKey().toPublicKeyString());
    await tr.broadcast();
    return tr;
}

// Convert a human amount (e.g. "12.5") into chain units given the asset precision.
export function toChainUnits(amount: string, precision: number): string {
    if (!amount) return "0";
    const [intPart, fracRaw = ""] = amount.split(".");
    const frac = (fracRaw + "0".repeat(precision)).slice(0, precision);
    const combined = `${intPart}${frac}`.replace(/^0+(?=\d)/, "");
    return combined || "0";
}

// --- HTLC ---------------------------------------------------------------
//
// The R-Squared chain has native HTLC ops (49 = htlc_create, 50 = htlc_redeem,
// 52 = htlc_extend). We use them on the RQETH side of the bridge.
//
// preimage_hash is a static_variant<bytes(20), bytes(20), bytes(32)>:
//   index 0 = RIPEMD-160
//   index 1 = HASH-160 (RIPEMD160(SHA256()))
//   index 2 = SHA-256
// We always use index 2 (SHA-256) to match the Ethereum HTLC contract.

export interface HtlcCreateParams {
    fromAccountId: string;              // "1.2.x" — paying & locking account
    toAccountId: string;                // "1.2.x" — the redeemer (usually EES 1.2.108 for withdraw)
    amount: {asset_id: string; amount: string}; // chain units (RQETH precision 8)
    hashlockHex: string;                // 32-byte hex (no 0x), same as Ethereum side
    preimageSize: number;               // bytes in the eventual preimage (32 for our flow)
    claimPeriodSeconds: number;         // how long the HTLC is claimable
    feeAssetId: string;
    activeWif: string;
}

export interface HtlcCreateResult {
    txId: string | null;
    htlcId: string | null;              // "1.16.x" — chain object id
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createHtlc(p: HtlcCreateParams): Promise<HtlcCreateResult> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr: any = new TransactionBuilder();
    const hashlockBytes = fromHex(p.hashlockHex);
    tr.add_type_operation("htlc_create", {
        fee: {amount: 0, asset_id: p.feeAssetId},
        from: p.fromAccountId,
        to: p.toAccountId,
        amount: p.amount,
        // static_variant: [2 = SHA-256, hex string of 32 bytes]
        preimage_hash: [2, p.hashlockHex],
        preimage_size: p.preimageSize,
        claim_period_seconds: p.claimPeriodSeconds,
        extensions: []
    });
    // Touch hashlockBytes to silence unused-var warnings; runtime uses hex.
    void hashlockBytes.length;
    await tr.set_required_fees();
    await tr.update_head_block();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const priv: any = PrivateKey.fromWif(p.activeWif);
    tr.add_signer(priv, priv.toPublicKey().toPublicKeyString());
    const result = await tr.broadcast();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const txId = Array.isArray(result) ? (result[0] as any)?.id : (result as any)?.id;
    // The new htlc id is in the operation_results: [[1, "1.16.x"]]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let htlcId: string | null = null;
    const opResults =
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (Array.isArray(result) ? (result[0] as any)?.operation_results : (result as any)?.operation_results) ?? null;
    if (Array.isArray(opResults) && opResults.length > 0) {
        const first = opResults[0];
        if (Array.isArray(first) && typeof first[1] === "string") {
            htlcId = first[1];
        }
    }
    return {txId: txId || null, htlcId};
}

// Build the EXACT same atomic withdraw transaction as the official RQRX portal:
//   op[0] = transfer(user -> EES, withdrawal fee, RQETH chain units)
//   op[1] = htlc_create(user -> EES, withdraw amount only, hashlock, timelock)
// Both ops in ONE TransactionBuilder so they're atomic on-chain. EES watches
// for this pair keyed by hashlock; if either is missing or the amounts don't
// match the session it registered via POST /withdraw, EES silently rejects.
export interface WithdrawTransferAndHtlcParams {
    fromAccountId: string;
    eesAccountId: string;                       // "1.2.108"
    feeAmountChain: string;                     // RQETH fee in chain units (e.g. "1500000" for 0.015)
    withdrawAmountChain: string;                // RQETH withdraw amount in chain units (NO fee added)
    rqethAssetId: string;                       // "1.3.1"
    hashlockHex: string;                        // 32-byte hex, no 0x
    preimageSize: number;                       // 32
    claimPeriodSeconds: number;                 // settings.withdraw_timelock * 60
    activeWif: string;
}

export interface WithdrawTransferAndHtlcResult {
    txId: string | null;
    htlcId: string | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createWithdrawTransferAndHtlc(
    p: WithdrawTransferAndHtlcParams
): Promise<WithdrawTransferAndHtlcResult> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr: any = new TransactionBuilder();

    // Op 0: transfer fee. Fees are paid in RQETH for an RQETH withdraw
    // (withdrawalFeeCurrency = "RQETH" matches what we send to EES).
    tr.add_type_operation("transfer", {
        fee: {amount: 0, asset_id: p.rqethAssetId},
        from: p.fromAccountId,
        to: p.eesAccountId,
        amount: {amount: p.feeAmountChain, asset_id: p.rqethAssetId},
        extensions: []
    });

    // Op 1: HTLC for the withdraw amount only (NOT amount + fee).
    tr.add_type_operation("htlc_create", {
        fee: {amount: 0, asset_id: p.rqethAssetId},
        from: p.fromAccountId,
        to: p.eesAccountId,
        amount: {amount: p.withdrawAmountChain, asset_id: p.rqethAssetId},
        preimage_hash: [2, p.hashlockHex],
        preimage_size: p.preimageSize,
        claim_period_seconds: p.claimPeriodSeconds,
        extensions: []
    });

    await tr.set_required_fees();
    await tr.update_head_block();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const priv: any = PrivateKey.fromWif(p.activeWif);
    tr.add_signer(priv, priv.toPublicKey().toPublicKeyString());
    const result = await tr.broadcast();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const txId = Array.isArray(result) ? (result[0] as any)?.id : (result as any)?.id;
    // operation_results is an array, one entry per op. The HTLC is op index 1,
    // and its result shape is [1, "1.16.x"]. Op 0 (transfer) returns void/null.
    let htlcId: string | null = null;
    const opResults =
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (Array.isArray(result) ? (result[0] as any)?.operation_results : (result as any)?.operation_results) ?? null;
    if (Array.isArray(opResults) && opResults.length >= 2) {
        const htlcOp = opResults[1];
        if (Array.isArray(htlcOp) && typeof htlcOp[1] === "string") {
            htlcId = htlcOp[1];
        }
    }
    return {txId: txId || null, htlcId};
}

export interface HtlcRedeemParams {
    htlcId: string;             // "1.16.x"
    redeemerAccountId: string;  // "1.2.x"
    preimageHex: string;        // 32-byte hex (no 0x)
    feeAssetId: string;
    activeWif: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function redeemHtlc(p: HtlcRedeemParams): Promise<any> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr: any = new TransactionBuilder();
    // `preimage: bytes()` is variable-length raw bytes; the SDK accepts the
    // raw hex string for bytes fields.
    tr.add_type_operation("htlc_redeem", {
        fee: {amount: 0, asset_id: p.feeAssetId},
        htlc_id: p.htlcId,
        redeemer: p.redeemerAccountId,
        preimage: p.preimageHex,
        extensions: []
    });
    await tr.set_required_fees();
    await tr.update_head_block();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const priv: any = PrivateKey.fromWif(p.activeWif);
    tr.add_signer(priv, priv.toPublicKey().toPublicKeyString());
    await tr.broadcast();
    return tr;
}

export function fromChainUnits(amount: string, precision: number): string {
    if (!amount) return "0";
    const s = amount.toString();
    if (precision === 0) return s;
    if (s.length <= precision) {
        return "0." + "0".repeat(precision - s.length) + s;
    }
    return s.slice(0, s.length - precision) + "." + s.slice(s.length - precision);
}

// --- Transfer -------------------------------------------------------------

export interface TransferParams {
    fromAccountId: string; // "1.2.x"
    toAccountName: string; // resolved on chain to id
    amount: {asset_id: string; amount: string}; // chain units
    feeAssetId: string;
    activeWif: string;
}

export interface TransferResult {
    txId: string | null;
    toAccountId: string;
}

// Send a `transfer` op. No memo for v1 — we can layer memos in once we add
// the memo-key encryption path. The active WIF signs.
export async function transfer(p: TransferParams): Promise<TransferResult> {
    const toAcc = await getAccount(p.toAccountName);
    if (!toAcc || !toAcc.id) {
        throw new Error(`Recipient account '${p.toAccountName}' not found on chain`);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr: any = new TransactionBuilder();
    tr.add_type_operation("transfer", {
        fee: {amount: 0, asset_id: p.feeAssetId},
        from: p.fromAccountId,
        to: toAcc.id,
        amount: p.amount,
        extensions: []
    });
    await tr.set_required_fees();
    await tr.update_head_block();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const priv: any = PrivateKey.fromWif(p.activeWif);
    tr.add_signer(priv, priv.toPublicKey().toPublicKeyString());
    const result = await tr.broadcast();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const txId = Array.isArray(result) ? (result[0] as any)?.id : (result as any)?.id;
    return {txId: txId || null, toAccountId: toAcc.id};
}
