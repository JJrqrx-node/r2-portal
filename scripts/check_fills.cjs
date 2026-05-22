const WebSocket = require("ws");
const ENDPOINT = "wss://node03.rsquared.digital:8090";

function call(ws, id, api, method, params) {
    return new Promise((resolve, reject) => {
        const msg = {id, method: "call", params: [api, method, params]};
        const onMessage = (raw) => {
            const m = JSON.parse(raw.toString());
            if (m.id === id) {
                ws.off("message", onMessage);
                if (m.error) reject(new Error(JSON.stringify(m.error)));
                else resolve(m.result);
            }
        };
        ws.on("message", onMessage);
        ws.send(JSON.stringify(msg));
    });
}

async function main() {
    const ws = new WebSocket(ENDPOINT);
    await new Promise((r) => ws.on("open", r));
    await call(ws, 1, 1, "login", ["", ""]);
    // history API
    await call(ws, 10, 1, "history", []);
    const historyApi = 4; // typical

    // Try fill_order_history via the history_api id obtained
    // Actually the chain returns the api id in the result, we just guessed 4. Try multiple.
    for (const apiId of [2, 3, 4, 5]) {
        try {
            const fills = await call(ws, 100 + apiId, apiId, "get_fill_order_history", ["RQRX", "RQETH", 5]);
            console.log(`apiId=${apiId} fills:`, JSON.stringify(fills, null, 2).slice(0, 2000));
            break;
        } catch (e) {
            console.log(`apiId=${apiId} err:`, e.message.slice(0, 100));
        }
    }
    ws.close();
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
