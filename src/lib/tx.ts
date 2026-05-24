// Transaction building, signing, broadcasting.
//
// All signing helpers accept a Signer that is one of:
//   { kind: "wif", activeWif }   — sign locally with the active WIF
//   { kind: "extension" }        — delegate to window.rsquared.signTransaction
//
// For the extension path we build the operations envelope and forward it to
// the R2 Wallet extension (v0.1.11+) which adds fees, signs, and broadcasts
// inside its service worker after the user approves in the popup.

import {PrivateKey, TransactionBuilder} from "@r-squared/rsquared-js";
import {fromHex} from "./bridge/secret";
import {getAccount} from "./chain";
import {signTransaction as extSignTransaction} from "./r2wallet";

// --- Signer ---------------------------------------------------------------

export type Signer =
    | {kind: "wif"; activeWif: string}
    | {kind: "extension"};

interface InternalOp {
    op_name: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    op_data: Record<string, any>;
}

interface InternalSignResult {
    txId: string | null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    operationResults: any[] | null;
}

// Common path: take a list of operations + signer and return {txId, opResults}.
async function buildAndSign(
    ops: InternalOp[],
    feeAssetId: string,
    signer: Signer
): Promise<InternalSignResult> {
    if (signer.kind === "extension") {
        const res = await extSignTransaction({operations: ops, feeAssetId});
        return {txId: res.txId, operationResults: res.operationResults};
    }
    // WIF path: build locally and broadcast.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr: any = new TransactionBuilder();
    for (const op of ops) {
        const opData = {...op.op_data} as Record<string, unknown>;
        if (!opData.fee || typeof opData.fee !== "object") {
            opData.fee = {amount: 0, asset_id: feeAssetId};
        }
        if (!Array.isArray(opData.extensions)) {
            opData.extensions = [];
        }
        tr.add_type_operation(op.op_name, opData);
    }
    await tr.set_required_fees();
    await tr.update_head_block();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const priv: any = PrivateKey.fromWif(signer.activeWif);
    tr.add_signer(priv, priv.toPublicKey().toPublicKeyString());
    const result = await tr.broadcast();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const head: any = Array.isArray(result) ? result[0] : result;
    const txId =
        head && typeof head === "object" && typeof head.id === "string"
            ? head.id
            : null;
    const operationResults =
        head && typeof head === "object" && Array.isArray(head.operation_results)
            ? head.operation_results
            : null;
    return {txId, operationResults};
}

// --- Limit orders ---------------------------------------------------------

export interface LimitOrderParams {
    sellerAccountId: string;          // "1.2.x"
    amountToSell: {asset_id: string; amount: string}; // in chain units
    minToReceive: {asset_id: string; amount: string};
    feeAssetId: string;
    expirationISO: string;            // e.g. "2026-05-23T12:00:00"
    fillOrKill?: boolean;
    signer: Signer;
}

export async function createLimitOrder(p: LimitOrderParams): Promise<InternalSignResult> {
    return buildAndSign(
        [
            {
                op_name: "limit_order_create",
                op_data: {
                    seller: p.sellerAccountId,
                    amount_to_sell: p.amountToSell,
                    min_to_receive: p.minToReceive,
                    expiration: p.expirationISO,
                    fill_or_kill: !!p.fillOrKill,
                },
            },
        ],
        p.feeAssetId,
        p.signer
    );
}

export interface CancelOrderParams {
    feePayingAccountId: string;
    orderId: string;     // "1.7.x"
    feeAssetId: string;
    signer: Signer;
}

export async function cancelLimitOrder(p: CancelOrderParams): Promise<InternalSignResult> {
    return buildAndSign(
        [
            {
                op_name: "limit_order_cancel",
                op_data: {
                    fee_paying_account: p.feePayingAccountId,
                    order: p.orderId,
                },
            },
        ],
        p.feeAssetId,
        p.signer
    );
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
    fromAccountId: string;
    toAccountId: string;
    amount: {asset_id: string; amount: string};
    hashlockHex: string;
    preimageSize: number;
    claimPeriodSeconds: number;
    feeAssetId: string;
    signer: Signer;
}

export interface HtlcCreateResult {
    txId: string | null;
    htlcId: string | null;
}

function extractHtlcId(opResults: unknown[] | null, opIndex: number): string | null {
    if (!Array.isArray(opResults) || opResults.length <= opIndex) return null;
    const entry = opResults[opIndex];
    if (Array.isArray(entry) && typeof entry[1] === "string") return entry[1];
    return null;
}

export async function createHtlc(p: HtlcCreateParams): Promise<HtlcCreateResult> {
    const hashlockBytes = fromHex(p.hashlockHex);
    void hashlockBytes.length;
    const res = await buildAndSign(
        [
            {
                op_name: "htlc_create",
                op_data: {
                    from: p.fromAccountId,
                    to: p.toAccountId,
                    amount: p.amount,
                    preimage_hash: [2, p.hashlockHex],
                    preimage_size: p.preimageSize,
                    claim_period_seconds: p.claimPeriodSeconds,
                },
            },
        ],
        p.feeAssetId,
        p.signer
    );
    return {txId: res.txId, htlcId: extractHtlcId(res.operationResults, 0)};
}

// Atomic withdraw: op[0] transfer fee + op[1] htlc_create. Matches the
// official RQRX portal flow that EES expects.
export interface WithdrawTransferAndHtlcParams {
    fromAccountId: string;
    eesAccountId: string;
    feeAmountChain: string;
    withdrawAmountChain: string;
    rqethAssetId: string;
    hashlockHex: string;
    preimageSize: number;
    claimPeriodSeconds: number;
    signer: Signer;
}

export interface WithdrawTransferAndHtlcResult {
    txId: string | null;
    htlcId: string | null;
}

export async function createWithdrawTransferAndHtlc(
    p: WithdrawTransferAndHtlcParams
): Promise<WithdrawTransferAndHtlcResult> {
    const res = await buildAndSign(
        [
            {
                op_name: "transfer",
                op_data: {
                    from: p.fromAccountId,
                    to: p.eesAccountId,
                    amount: {amount: p.feeAmountChain, asset_id: p.rqethAssetId},
                },
            },
            {
                op_name: "htlc_create",
                op_data: {
                    from: p.fromAccountId,
                    to: p.eesAccountId,
                    amount: {amount: p.withdrawAmountChain, asset_id: p.rqethAssetId},
                    preimage_hash: [2, p.hashlockHex],
                    preimage_size: p.preimageSize,
                    claim_period_seconds: p.claimPeriodSeconds,
                },
            },
        ],
        p.rqethAssetId,
        p.signer
    );
    return {txId: res.txId, htlcId: extractHtlcId(res.operationResults, 1)};
}

export interface HtlcRedeemParams {
    htlcId: string;
    redeemerAccountId: string;
    preimageHex: string;
    feeAssetId: string;
    signer: Signer;
}

export async function redeemHtlc(p: HtlcRedeemParams): Promise<InternalSignResult> {
    return buildAndSign(
        [
            {
                op_name: "htlc_redeem",
                op_data: {
                    htlc_id: p.htlcId,
                    redeemer: p.redeemerAccountId,
                    preimage: p.preimageHex,
                },
            },
        ],
        p.feeAssetId,
        p.signer
    );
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
    fromAccountId: string;
    toAccountName: string;
    amount: {asset_id: string; amount: string};
    feeAssetId: string;
    signer: Signer;
}

export interface TransferResult {
    txId: string | null;
    toAccountId: string;
}

// Send a `transfer` op. The recipient name is resolved on chain to an id
// before the envelope is built so the extension popup shows the resolved
// destination (and so a name-resolution failure aborts before any prompt).
export async function transfer(p: TransferParams): Promise<TransferResult> {
    const toAcc = await getAccount(p.toAccountName);
    if (!toAcc || !toAcc.id) {
        throw new Error(`Recipient account '${p.toAccountName}' not found on chain`);
    }
    const res = await buildAndSign(
        [
            {
                op_name: "transfer",
                op_data: {
                    from: p.fromAccountId,
                    to: toAcc.id,
                    amount: p.amount,
                },
            },
        ],
        p.feeAssetId,
        p.signer
    );
    return {txId: res.txId, toAccountId: toAcc.id};
}

// --- Signer helpers -------------------------------------------------------

// Convenience builder: given an unlocked session-like object, pick the right
// signer variant. Keeps call sites short.
export function signerFromSession(s: {
    source: "brainkey" | "extension";
    privKeys?: {active: string} | null | undefined;
}): Signer {
    if (s.source === "extension") return {kind: "extension"};
    if (!s.privKeys || !s.privKeys.active) {
        throw new Error("Cannot sign locally: active private key is missing.");
    }
    return {kind: "wif", activeWif: s.privKeys.active};
}
