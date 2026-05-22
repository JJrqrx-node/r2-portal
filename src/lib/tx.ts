// Transaction building, signing, broadcasting.

import {PrivateKey, TransactionBuilder} from "@r-squared/rsquared-js";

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

export function fromChainUnits(amount: string, precision: number): string {
    if (!amount) return "0";
    const s = amount.toString();
    if (precision === 0) return s;
    if (s.length <= precision) {
        return "0." + "0".repeat(precision - s.length) + s;
    }
    return s.slice(0, s.length - precision) + "." + s.slice(s.length - precision);
}
