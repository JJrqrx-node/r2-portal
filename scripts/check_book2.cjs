// Check order book + recent trades + ticker to verify which direction
// the chain considers "best bid" / "best ask" for the RQRX/RQETH pair.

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
    const dbApi = await call(ws, 2, 1, "database", []);

    const book = await call(ws, 3, dbApi, "get_order_book", ["RQRX", "RQETH", 5]);
    const ticker = await call(ws, 4, dbApi, "get_ticker", ["RQRX", "RQETH", false]);

    console.log("ticker.latest =", ticker.latest);
    console.log("ticker.lowest_ask =", ticker.lowest_ask);
    console.log("ticker.highest_bid =", ticker.highest_bid);
    console.log();
    console.log("book.asks[0]:", book.asks[0]);
    console.log("book.asks[last]:", book.asks[book.asks.length - 1]);
    console.log();
    console.log("book.bids[0]:", book.bids[0]);
    console.log("book.bids[last]:", book.bids[book.bids.length - 1]);

    ws.close();
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
