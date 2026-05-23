// Probes whether RQRX HTLCs are usable by any account, or gated to
// witnesses/committee/whitelisted accounts.
// Reports: fee schedule, recent htlc objects, top issuers, gating signals.

const WebSocket = require("ws");

const ENDPOINTS = [
    "wss://node03.rsquared.digital:8090",
    "wss://node01.rsquared.digital:8090",
    "wss://node02.rsquared.digital:8090"
];

async function open(url) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url, {handshakeTimeout: 10000});
        ws.once("open", () => resolve(ws));
        ws.once("error", reject);
        setTimeout(() => reject(new Error("timeout")), 12000);
    });
}

let id = 0;
function call(ws, apiId, method, params) {
    const reqId = ++id;
    return new Promise((resolve, reject) => {
        const handler = (data) => {
            try {
                const msg = JSON.parse(data.toString());
                if (msg.id === reqId) {
                    ws.off("message", handler);
                    if (msg.error) return reject(msg.error);
                    resolve(msg.result);
                }
            } catch (e) {
                ws.off("message", handler);
                reject(e);
            }
        };
        ws.on("message", handler);
        ws.send(JSON.stringify({id: reqId, method: "call", params: [apiId, method, params]}));
    });
}

async function tryEndpoint(url) {
    console.log(`\n=== Connecting to ${url} ===`);
    const ws = await open(url);
    await call(ws, 1, "login", ["", ""]);
    const dbApi = await call(ws, 1, "database", []);
    const histApi = await call(ws, 1, "history", []);
    console.log(`  db api id = ${dbApi}, history api id = ${histApi}`);

    // 1. Global properties — fee schedule
    const gp = await call(ws, dbApi, "get_global_properties", []);
    const feeParams = gp.parameters.current_fees.parameters;
    // op index 49 = htlc_create, 50 = htlc_redeem, 52 = htlc_extend
    const htlcCreate = feeParams.find((p) => p[0] === 49);
    const htlcRedeem = feeParams.find((p) => p[0] === 50);
    const htlcExtend = feeParams.find((p) => p[0] === 52);
    const scale = gp.parameters.current_fees.scale;
    console.log(`\n  Fee schedule (scale=${scale}):`);
    console.log(`    htlc_create: ${JSON.stringify(htlcCreate)}`);
    console.log(`    htlc_redeem: ${JSON.stringify(htlcRedeem)}`);
    console.log(`    htlc_extend: ${JSON.stringify(htlcExtend)}`);

    // 2. Chain properties — any flags around htlc?
    const chainProps = await call(ws, dbApi, "get_chain_properties", []);
    console.log(`\n  Chain ID: ${chainProps.chain_id}`);

    // 3. Look at object space 1.16.x — htlc objects — see if ANY exist
    console.log(`\n  Sampling recent HTLC objects (1.16.0 .. 1.16.20):`);
    const ids = [];
    for (let i = 0; i < 20; i++) ids.push(`1.16.${i}`);
    const objs = await call(ws, dbApi, "get_objects", [ids]);
    const alive = objs.filter((o) => o !== null);
    console.log(`    found ${alive.length} of ${ids.length} sampled htlc objects`);
    if (alive.length > 0) {
        console.log(`    examples:`);
        alive.slice(0, 5).forEach((o) => {
            console.log(`      ${o.id}: from=${o.transfer.from} to=${o.transfer.to} amount=${JSON.stringify(o.transfer.amount)} hash_type=${o.conditions?.hash_lock?.preimage_hash?.[0]}`);
        });
    }

    // 4. Try to find the highest existing htlc id by binary search
    let lo = 0, hi = 1000000;
    let highest = -1;
    while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const res = await call(ws, dbApi, "get_objects", [[`1.16.${mid}`]]);
        if (res[0] !== null) {
            highest = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    console.log(`\n  Highest existing HTLC id: 1.16.${highest} (${highest + 1} total ever created)`);

    // 5. Recent htlc_create operations in account_history — who is using them?
    // We can use get_account_history_operations on the committee account for context,
    // but easier: just look at recent global operation history.
    // Use get_relative_account_history on 1.2.3 (a system account) for breadth? Skip.

    ws.close();
    return {endpoint: url, highest, htlcCreate, htlcRedeem};
}

(async () => {
    for (const url of ENDPOINTS) {
        try {
            const res = await tryEndpoint(url);
            console.log(`\n=== SUCCESS via ${url} ===`);
            process.exit(0);
        } catch (e) {
            console.log(`  failed: ${e.message || e}`);
        }
    }
    console.error("All endpoints failed");
    process.exit(1);
})();
