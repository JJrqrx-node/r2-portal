// Quick balance check for jj-r2 via direct RPC
const WebSocket = require('ws');
const ws = new WebSocket('wss://node03.rsquared.digital:8090');

let id = 1;
const send = (method, params) => new Promise((resolve, reject) => {
  const callId = id++;
  const handler = (raw) => {
    const msg = JSON.parse(raw);
    if (msg.id === callId) {
      ws.off('message', handler);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  };
  ws.on('message', handler);
  ws.send(JSON.stringify({id: callId, method, params}));
});

ws.on('open', async () => {
  try {
    await send('call', [1, 'login', ['', '']]);
    const dbApi = await send('call', [1, 'database', []]);
    const accounts = await send('call', [dbApi, 'get_full_accounts', [['jj-r2'], false]]);
    const acc = accounts[0][1];
    const rqrx = acc.balances.find(b => b.asset_type === '1.3.0');
    const balance = rqrx ? rqrx.balance / 100000 : 0;
    console.log(JSON.stringify({account: 'jj-r2', id: acc.account.id, rqrx_balance: balance, raw: rqrx?.balance ?? 0}));
    ws.close();
  } catch (e) {
    console.error('ERR:', e.message);
    ws.close();
    process.exit(1);
  }
});
ws.on('error', e => { console.error('WS:', e.message); process.exit(1); });
