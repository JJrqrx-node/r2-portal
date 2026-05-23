// Thin client for the R-Squared External Exchange Service (EES) backend.
// This is the same backend the official portal.rsquared.digital site calls
// for ETH <-> RQETH bridge orchestration. It is publicly reachable with
// CORS `*`, so we can call it directly from the browser.
//
// Real API shape (reverse-engineered from the official portal JS):
//   POST /settings                                      [actually GET]
//   POST /deposit                       body: {rsquaredAccount, hashLock}
//                                       returns: {id: <sessionId>}
//   POST /deposit/submitted             body: {sessionId}
//                                       returns: {submitted: boolean}
//   POST /deposit/get-external-contract-id  body: {sessionId}
//                                       returns: {contractId, sender, ...}
//   POST /withdraw                      body: {rsquaredAccount,
//                                              amountToPayInRQETH,
//                                              addressOfUserInEthereum,
//                                              withdrawalFeeAmount,
//                                              withdrawalFeeCurrency}
//                                       returns: {id: <sessionId>}
//   POST /withdraw/get-external-contract-id body: {sessionId}
//                                       returns: {contractId}
//
// CRITICAL: hashLock must be 0x-prefixed when sent to /deposit. The official
// portal calls `ensureHasPrefix(hash)` before sending.
//
// CRITICAL: the sessionId returned from POST /deposit and POST /withdraw is
// the ONLY way to query subsequent status. The hashlock alone is NOT enough.
// Callers must persist the returned sessionId.

const BASE_URL = "https://ees-sta.rsquared.digital";

export interface EesSettings {
    deposit_contract_address: string;   // 0x4545... — ETH HTLC for deposits
    withdraw_contract_address: string;  // 0x82a7... — ETH HTLC for withdraws
    receiver_address: string;           // 0xeD88... — EES Ethereum receiver
    minimum_deposit: string;            // wei, string
    minimum_withdraw: string;           // wei, string
    minimum_timelock: number;           // MINUTES (deposit) — official portal multiplies by 60
    withdraw_timelock: number;          // MINUTES (withdraw) — multiply by 60 for HTLC seconds
    rqrx_withdrawal_fee: number;        // FLAT RQRX fee (e.g. 0.015 RQRX), NOT a percentage
    rqeth_withdrawal_fee: number;       // FLAT RQETH fee (e.g. 0.015 RQETH), NOT a percentage
    rqeth_asset_symbol: string;
    rsquared_ees_account: string;       // "1.2.108"
}

export interface DepositSubmitRequest {
    rsquaredAccount: string;            // account name on R-Squared
    hashLock: string;                   // hex (with or without 0x; we normalize)
}

export interface WithdrawSubmitRequest {
    rsquaredAccount: string;
    amountToPayInRQETH: string;         // RQETH chain units (precision 8)
    addressOfUserInEthereum: string;    // 0x...
    withdrawalFeeAmount: string;        // chain units
    withdrawalFeeCurrency: "RQRX" | "RQETH";
}

export interface SubmitResponse {
    /** EES session id — primary key for all subsequent status calls. */
    id: string;
}

export class EesError extends Error {
    statusCode: number;
    path: string;
    body: string;
    constructor(statusCode: number, path: string, body: string) {
        super(`EES ${path}: HTTP ${statusCode}: ${body}`);
        this.name = "EesError";
        this.statusCode = statusCode;
        this.path = path;
        this.body = body;
    }
}

function ensureHasPrefix(hex: string): string {
    return hex.startsWith("0x") || hex.startsWith("0X") ? hex : "0x" + hex;
}

async function get<T>(path: string): Promise<T> {
    const res = await fetch(`${BASE_URL}${path}`, {
        method: "GET",
        headers: {Accept: "application/json"}
    });
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new EesError(res.status, path, text);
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
    const text = await res.text();
    if (!res.ok) {
        throw new EesError(res.status, path, text);
    }
    // Some EES endpoints return 200 with an error body; defensively parse.
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch {
        throw new EesError(200, path, `non-JSON response: ${text.slice(0, 200)}`);
    }
    return json as TRes;
}

export async function getSettings(): Promise<EesSettings> {
    return get<EesSettings>("/settings");
}

/** Submit a deposit request. Returns the sessionId. Persist it. */
export async function submitDeposit(req: DepositSubmitRequest): Promise<string> {
    const r = await post<DepositSubmitRequest, {id?: string}>("/deposit", {
        rsquaredAccount: req.rsquaredAccount,
        hashLock: ensureHasPrefix(req.hashLock)
    });
    if (!r || typeof r.id !== "string" || r.id.length === 0) {
        throw new EesError(
            200,
            "/deposit",
            `EES accepted request but returned no sessionId: ${JSON.stringify(r)}`
        );
    }
    return r.id;
}

/** Submit a withdraw request. Returns the sessionId. Persist it. */
export async function submitWithdraw(req: WithdrawSubmitRequest): Promise<string> {
    const r = await post<WithdrawSubmitRequest, {id?: string}>("/withdraw", req);
    if (!r || typeof r.id !== "string" || r.id.length === 0) {
        throw new EesError(
            200,
            "/withdraw",
            `EES accepted request but returned no sessionId: ${JSON.stringify(r)}`
        );
    }
    return r.id;
}

/** Has EES seen + confirmed the deposit's ETH HTLC on the internal (R-Squared)
 *  blockchain? Used by the deposit flow to wait for mirror completion. */
export async function isDepositSubmitted(sessionId: string): Promise<boolean> {
    try {
        const r = await post<{sessionId: string}, {submitted?: boolean}>(
            "/deposit/submitted",
            {sessionId}
        );
        return !!r.submitted;
    } catch {
        return false;
    }
}

/** Has EES funded the matching ETH HTLC for this deposit? Returns the bytes32
 *  contractId once it exists. */
export async function getDepositExternalContractId(
    sessionId: string
): Promise<string | null> {
    try {
        const r = await post<
            {sessionId: string},
            {contractId?: string}
        >("/deposit/get-external-contract-id", {sessionId});
        return r.contractId || null;
    } catch {
        return null;
    }
}

/** Has EES funded the matching ETH HTLC for this withdraw? Returns the bytes32
 *  contractId once it exists. This is the primary signal that the withdraw
 *  mirror has landed on Ethereum. */
export async function getWithdrawExternalContractId(
    sessionId: string
): Promise<string | null> {
    try {
        const r = await post<
            {sessionId: string},
            {contractId?: string}
        >("/withdraw/get-external-contract-id", {sessionId});
        return r.contractId || null;
    } catch {
        return null;
    }
}
