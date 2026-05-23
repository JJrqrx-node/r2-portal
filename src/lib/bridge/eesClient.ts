// Thin client for the R-Squared External Exchange Service (EES) backend.
// This is the same backend the official portal.rsquared.digital site calls
// for ETH <-> RQETH bridge orchestration. It is publicly reachable with
// CORS `*`, so we can call it directly from the browser.

const BASE_URL = "https://ees-sta.rsquared.digital";

export interface EesSettings {
    deposit_contract_address: string;   // 0x4545... — ETH HTLC for deposits
    withdraw_contract_address: string;  // 0x82a7... — ETH HTLC for withdraws
    receiver_address: string;           // 0xeD88... — EES Ethereum receiver
    minimum_deposit: string;            // wei, string
    minimum_withdraw: string;           // wei, string
    minimum_timelock: number;           // seconds (deposit)
    withdraw_timelock: number;          // seconds
    rqrx_withdrawal_fee: number;        // 0.015 = 1.5%
    rqeth_withdrawal_fee: number;
    rqeth_asset_symbol: string;
    rsquared_ees_account: string;       // "1.2.108"
}

export interface DepositSubmitRequest {
    rsquaredAccount: string;            // account name on R-Squared
    hashLock: string;                   // hex, no 0x prefix
}

export interface DepositSubmitResponse {
    // EES echoes the deposit id / hashlock back; shape is intentionally
    // loose because the upstream backend evolves.
    [k: string]: unknown;
}

export interface WithdrawSubmitRequest {
    rsquaredAccount: string;
    amountToPayInRQETH: string;         // RQETH chain units (precision 8)
    addressOfUserInEthereum: string;    // 0x...
    withdrawalFeeAmount: string;        // chain units
    withdrawalFeeCurrency: "RQRX" | "RQETH";
}

async function get<T>(path: string): Promise<T> {
    const res = await fetch(`${BASE_URL}${path}`, {
        method: "GET",
        headers: {Accept: "application/json"}
    });
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`EES GET ${path} failed: ${res.status} ${text}`);
    }
    return (await res.json()) as T;
}

async function post<TReq, TRes>(path: string, body: TReq): Promise<TRes> {
    const res = await fetch(`${BASE_URL}${path}`, {
        method: "POST",
        headers: {
            Accept: "application/json",
            "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
    });
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`EES POST ${path} failed: ${res.status} ${text}`);
    }
    return (await res.json()) as TRes;
}

export async function getSettings(): Promise<EesSettings> {
    return get<EesSettings>("/settings");
}

export async function submitDeposit(
    req: DepositSubmitRequest
): Promise<DepositSubmitResponse> {
    return post<DepositSubmitRequest, DepositSubmitResponse>("/deposit", req);
}

export async function submitWithdraw(
    req: WithdrawSubmitRequest
): Promise<unknown> {
    return post<WithdrawSubmitRequest, unknown>("/withdraw", req);
}

// Status helpers. The EES exposes "get-external-contract-id" style endpoints
// that resolve, given a hashlock, the corresponding Ethereum HTLC contract
// id (bytes32). We probe for it on a poll.
export async function getDepositExternalContractId(
    hashLockHex: string
): Promise<string | null> {
    try {
        const r = await get<{contractId?: string; contract_id?: string}>(
            `/deposit/get-external-contract-id?hashLock=${encodeURIComponent(hashLockHex)}`
        );
        return r.contractId || r.contract_id || null;
    } catch {
        return null;
    }
}

export async function getWithdrawExternalContractId(
    hashLockHex: string
): Promise<string | null> {
    try {
        const r = await get<{contractId?: string; contract_id?: string}>(
            `/withdraw/get-external-contract-id?hashLock=${encodeURIComponent(hashLockHex)}`
        );
        return r.contractId || r.contract_id || null;
    } catch {
        return null;
    }
}

export async function isDepositSubmitted(
    hashLockHex: string
): Promise<boolean> {
    try {
        const r = await get<{submitted?: boolean}>(
            `/deposit/submitted?hashLock=${encodeURIComponent(hashLockHex)}`
        );
        return !!r.submitted;
    } catch {
        return false;
    }
}
