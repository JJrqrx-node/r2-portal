// Verify the new VWAP math against current live book.
//
// BUY  RQRX -> walk book.bids[] (sellers, cheapest USD first)
// SELL RQRX -> walk book.asks[] (buyers, highest USD first)

const WebSocket = require("ws");

const ENDPOINT = "wss://node03.rsquared.digital:8090";
const ETH_USD = 2068;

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

function walk(levels, desiredBase, ethUsd) {
    const out = [];
    let remaining = desiredBase;
    let totalBase = 0;
    let totalQuote = 0;
    let totalUsd = 0;
    for (const l of levels) {
        if (remaining <= 0) break;
        const native = parseFloat(l.price);
        const lvlBase = parseFloat(l.base);
        const lvlQuote = parseFloat(l.quote);
        const usdPrice = (1 / native) * ethUsd;
        const take = Math.min(remaining, lvlBase);
        const quoteTake = lvlQuote * (take / lvlBase);
        const usdValue = take * usdPrice;
        out.push({usdPrice, baseFilled: take, quoteFilled: quoteTake, usdValue});
        totalBase += take;
        totalQuote += quoteTake;
        totalUsd += usdValue;
        remaining -= take;
    }
    return {levels: out, totalBase, totalQuote, totalUsd, vwap: totalBase > 0 ? totalUsd / totalBase : null, unfilled: remaining};
}

async function main() {
    const ws = new WebSocket(ENDPOINT);
    await new Promise((r) => ws.on("open", r));
    await call(ws, 1, 1, "login", ["", ""]);
    const dbApi = await call(ws, 2, 1, "database", []);
    const book = await call(ws, 3, dbApi, "get_order_book", ["RQRX", "RQETH", 20]);

    console.log("=== TOP OF BOOK ===");
    const sellerNative = parseFloat(book.bids[0].price);
    const buyerNative = parseFloat(book.asks[0].price);
    console.log(`Cheapest seller (book.bids[0]) USD: $${((1/sellerNative)*ETH_USD).toFixed(8)} | size ${book.bids[0].base} RQRX`);
    console.log(`Highest buyer  (book.asks[0]) USD: $${((1/buyerNative)*ETH_USD).toFixed(8)} | size ${book.asks[0].base} RQRX`);

    console.log("\n=== BUY 100k RQRX (walk book.bids) ===");
    const buy = walk(book.bids, 100_000, ETH_USD);
    console.log(`VWAP: $${buy.vwap?.toFixed(8)} | filled ${buy.totalBase.toFixed(2)} | levels ${buy.levels.length}`);
    buy.levels.forEach((l, i) => console.log(`  [${i}] $${l.usdPrice.toFixed(8)} x ${l.baseFilled.toFixed(2)} RQRX = $${l.usdValue.toFixed(2)}`));

    console.log("\n=== SELL 100k RQRX (walk book.asks) ===");
    const sell = walk(book.asks, 100_000, ETH_USD);
    console.log(`VWAP: $${sell.vwap?.toFixed(8)} | filled ${sell.totalBase.toFixed(2)} | levels ${sell.levels.length}`);
    sell.levels.forEach((l, i) => console.log(`  [${i}] $${l.usdPrice.toFixed(8)} x ${l.baseFilled.toFixed(2)} RQRX = $${l.usdValue.toFixed(2)}`));

    ws.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
