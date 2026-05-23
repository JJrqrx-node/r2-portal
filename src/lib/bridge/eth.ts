// Ethereum HTLC client. No viem / wagmi / ethers — we do minimal ABI
// encoding by hand to keep the bundle small and avoid a large transitive
// dependency surface. Talks to whatever EIP-1193 provider the user picked
// (MetaMask, Rabby, Coinbase Wallet, Brave, etc.) via the wallet picker.
//
// HTLC contract ABI we use:
//   function newContract(address payable _receiver, bytes32 _hashlock,
//                        uint256 _timelock) external payable returns (bytes32)
//   function getContract(bytes32 _contractId) external view returns
//       (address sender, address receiver, uint256 amount, bytes32 hashlock,
//        uint256 timelock, bool withdrawn, bool refunded, bytes32 preimage)
//   function withdraw(bytes32 _contractId, bytes32 _preimage) external
//   function refund(bytes32 _contractId) external
//   function getFee() external view returns (uint256)
//   event LogHTLCNew(bytes32 indexed contractId, address indexed sender,
//                    address indexed receiver, uint256 amount,
//                    bytes32 hashlock, uint256 timelock)

import type {Eip1193Provider} from "./walletConnect";

/** 4-byte function selectors (keccak256 of the signature, first 4 bytes).
 * Verified against the live contract bytecode at
 * 0x4545a7aa2B8126751C106dc940AB9F2f788eD55F (deposit) and
 * 0x82a7a82b0477D40B2E1d342DD3601188a693c8FF (withdraw) on mainnet. */
export const SELECTORS = {
    newContract: "0x335ef5bd",  // newContract(address,bytes32,uint256)
    getContract: "0xe16c7d98",  // getContract(bytes32)
    withdraw: "0x63615149",     // withdraw(bytes32,bytes32)
    refund: "0x7249fbb6",       // refund(bytes32)
    getFee: "0xced72f87"        // getFee()
};

// --- ABI helpers (minimal hand-rolled encoding) ----------------------------

function strip0x(s: string): string {
    return s.startsWith("0x") || s.startsWith("0X") ? s.slice(2) : s;
}

function pad32(hex: string): string {
    const clean = strip0x(hex).toLowerCase();
    if (clean.length > 64) throw new Error(`Value too long for uint256: ${hex}`);
    return clean.padStart(64, "0");
}

function bytesToHex(b: Uint8Array): string {
    let s = "";
    for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
    return s;
}

function bigintToHex(n: bigint): string {
    if (n < 0n) throw new Error("negative bigint");
    return n.toString(16);
}

function encodeAddress(addr: string): string {
    const clean = strip0x(addr).toLowerCase();
    if (clean.length !== 40) throw new Error(`Bad address: ${addr}`);
    return pad32(clean);
}

function encodeBytes32(value: string | Uint8Array): string {
    if (typeof value !== "string") {
        const hex = bytesToHex(value);
        if (hex.length > 64) throw new Error("bytes32 too long");
        return hex.padStart(64, "0");
    }
    const clean = strip0x(value);
    if (clean.length > 64) throw new Error("bytes32 too long");
    return clean.padStart(64, "0");
}

function encodeUint(value: bigint | number | string): string {
    const n = typeof value === "bigint" ? value : BigInt(value);
    return pad32(bigintToHex(n));
}

// --- response decoding -----------------------------------------------------

function decodeBytes32(hex: string, offset: number): string {
    return "0x" + strip0x(hex).slice(offset * 2, offset * 2 + 64);
}

function decodeAddress(hex: string, offset: number): string {
    const slot = strip0x(hex).slice(offset * 2, offset * 2 + 64);
    return "0x" + slot.slice(24); // last 20 bytes
}

function decodeUint(hex: string, offset: number): bigint {
    const slot = strip0x(hex).slice(offset * 2, offset * 2 + 64);
    return BigInt("0x" + slot);
}

function decodeBool(hex: string, offset: number): boolean {
    return decodeUint(hex, offset) !== 0n;
}

// --- provider abstraction --------------------------------------------------

export interface SendTxParams {
    provider: Eip1193Provider;
    from: string;
    to: string;
    data: string;
    value?: bigint; // wei
}

export async function sendTx(p: SendTxParams): Promise<string> {
    const txHash = await p.provider.request({
        method: "eth_sendTransaction",
        params: [{
            from: p.from,
            to: p.to,
            data: p.data,
            ...(p.value !== undefined && p.value > 0n
                ? {value: "0x" + p.value.toString(16)}
                : {})
        }]
    });
    return txHash as string;
}

export async function ethCall(
    provider: Eip1193Provider,
    to: string,
    data: string
): Promise<string> {
    const result = await provider.request({
        method: "eth_call",
        params: [{to, data}, "latest"]
    });
    return result as string;
}

// --- HTLC operations -------------------------------------------------------

export interface NewContractParams {
    provider: Eip1193Provider;
    from: string;
    contractAddress: string;
    receiver: string;
    hashlockHex: string;     // 32-byte hex
    timelockSeconds: bigint; // absolute unix timestamp
    valueWei: bigint;        // includes fee + amount
}

/** Submit the ETH HTLC "newContract" tx. Returns the tx hash. */
export async function newContract(p: NewContractParams): Promise<string> {
    const data =
        SELECTORS.newContract +
        encodeAddress(p.receiver) +
        encodeBytes32(p.hashlockHex) +
        encodeUint(p.timelockSeconds);
    return sendTx({
        provider: p.provider,
        from: p.from,
        to: p.contractAddress,
        data,
        value: p.valueWei
    });
}

export interface HtlcOnChain {
    sender: string;
    receiver: string;
    amount: bigint;
    hashlock: string;
    timelock: bigint;
    withdrawn: boolean;
    refunded: boolean;
    preimage: string;
}

export async function getContract(
    provider: Eip1193Provider,
    contractAddress: string,
    contractId: string
): Promise<HtlcOnChain | null> {
    const data = SELECTORS.getContract + encodeBytes32(contractId);
    const result = await ethCall(provider, contractAddress, data);
    if (!result || result === "0x") return null;
    return {
        sender: decodeAddress(result, 0),
        receiver: decodeAddress(result, 1),
        amount: decodeUint(result, 2),
        hashlock: decodeBytes32(result, 3),
        timelock: decodeUint(result, 4),
        withdrawn: decodeBool(result, 5),
        refunded: decodeBool(result, 6),
        preimage: decodeBytes32(result, 7)
    };
}

export async function withdraw(
    provider: Eip1193Provider,
    from: string,
    contractAddress: string,
    contractId: string,
    preimageHex: string
): Promise<string> {
    const data =
        SELECTORS.withdraw +
        encodeBytes32(contractId) +
        encodeBytes32(preimageHex);
    return sendTx({provider, from, to: contractAddress, data});
}

export async function refund(
    provider: Eip1193Provider,
    from: string,
    contractAddress: string,
    contractId: string
): Promise<string> {
    const data = SELECTORS.refund + encodeBytes32(contractId);
    return sendTx({provider, from, to: contractAddress, data});
}

export async function getFee(
    provider: Eip1193Provider,
    contractAddress: string
): Promise<bigint> {
    const result = await ethCall(provider, contractAddress, SELECTORS.getFee);
    if (!result || result === "0x") return 0n;
    return BigInt(result);
}

// --- LogHTLCNew event helper -----------------------------------------------
//
// After we submit newContract(), the contract emits LogHTLCNew with the
// contractId in the first indexed topic. We look up the receipt and read it.
// Topic[0] = keccak256("LogHTLCNew(bytes32,address,address,uint256,bytes32,uint256)")
// = 0x0c5ebdcbafe7df16cc91d8e2d8d3b3f0a13d7e6c... (we trust the receipt's
// first log from our contract instead of hardcoding the hash).

export async function getReceipt(
    provider: Eip1193Provider,
    txHash: string
): Promise<{
    status: bigint;
    contractId: string | null;
    blockNumber: bigint;
} | null> {
    const r = (await provider.request({
        method: "eth_getTransactionReceipt",
        params: [txHash]
    })) as {
        status?: string;
        logs?: {topics: string[]; data: string; address: string}[];
        blockNumber?: string;
    } | null;
    if (!r) return null;
    const status = r.status ? BigInt(r.status) : 0n;
    let contractId: string | null = null;
    // The HTLC contract emits LogHTLCNew where topics[1] is the indexed
    // bytes32 contractId. Pull it from the first log emitted by our contract.
    if (r.logs && r.logs.length > 0) {
        const log = r.logs[0];
        if (log.topics && log.topics.length >= 2) {
            contractId = log.topics[1];
        }
    }
    return {
        status,
        contractId,
        blockNumber: r.blockNumber ? BigInt(r.blockNumber) : 0n
    };
}

export async function getCurrentBlock(
    provider: Eip1193Provider
): Promise<bigint> {
    const r = (await provider.request({
        method: "eth_blockNumber",
        params: []
    })) as string;
    return BigInt(r);
}
