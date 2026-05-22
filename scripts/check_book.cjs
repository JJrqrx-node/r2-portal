const WebSocket = require('ws');
const ws = new WebSocket('wss://node03.rsquared.digital:8090');
let id = 1;
const send = (m, p) => new Promise((res, rej) => {
  const cid = id++;
  const h = (raw) => {
    const msg = JSON.parse(raw);
    if (msg.id === cid) { ws.off('message', h); msg.error ? rej(msg.error) : res(msg.result); }
  };
  ws.on('message', h);
  ws.send(JSON.stringify({id: cid, method: m, params: p}));
});
ws.on('open', async () => {
  try {
    await send('call', [1, 'login', ['', '']]);
    const db = await send('call', [1, 'database', []]);
    // RQRX = 1.3.0, RQETH = 1.3.x — let me find by symbol
    const assets = await send('call', [db, 'lookup_asset_symbols', [['RQRX', 'RQETH']]]);
    console.log('Assets:', JSON.stringify(assets.map(a => ({sym: a.symbol, id: a.id, precision: a.precision}))));
    const book = await send('call', [db, 'get_order_book', ['RQRX', 'RQETH', 5]]);
    console.log('Top 5 bids (RQRX/RQETH native):', JSON.stringify(book.bids.slice(0,5), null, 2));
    console.log('Top 5 asks (RQRX/RQETH native):', JSON.stringify(book.asks.slice(0,5), null, 2));
    // ETH/USD from coingecko
    ws.close();
  } catch (e) {
    console.error('ERR', e);
    ws.close(); process.exit(1);
  }
});
