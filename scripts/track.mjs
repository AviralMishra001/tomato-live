import { createHmac, randomUUID } from 'node:crypto';
const U = 'http://localhost:3000/api', sleep = ms => new Promise(r => setTimeout(r, ms));
const call = async (m, p, b, t, h = {}) => {
  const r = await fetch(U + p, { method: m, body: b && JSON.stringify(b),
    headers: { 'Content-Type': 'application/json', ...(t && { Authorization: `Bearer ${t}` }), ...h } });
  return { s: r.status, b: await r.json().catch(() => ({})) };
};
const near = { lat: 10 + Math.random() * 60, lng: 10 + Math.random() * 100 };
const a = (await call('POST', '/eval/actors', { riders: 1, restaurants: 1, customers: 1, near })).b;
const [rd, R, C] = [a.riders[0], a.restaurants[0], a.customers[0]];
const ping = (d = 0) => call('POST', `/riders/${rd.id}/location`, { lat: near.lat + d, lng: near.lng }, rd.token);
await ping(0.02);
const o = (await call('POST', '/orders', { restaurant_id: R.id, total: 100 }, C.token, { 'Idempotency-Key': randomUUID() })).b;
const raw = JSON.stringify({ id: randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: 100 } });
const t = Math.floor(Date.now() / 1000);
await fetch(U + '/payments/webhook', { method: 'POST', body: raw,
  headers: { 'X-Signature': `t=${t},v1=${createHmac('sha256', process.env.WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex')}` } });
for (const s of ['ACCEPTED', 'READY']) await call('POST', `/orders/${o.id}/status`, { status: s }, R.token);
let f; while (!f) { await sleep(500); f = (await call('GET', `/riders/${rd.id}/offers`, null, rd.token)).b.offers[0]; }
await call('POST', `/riders/${rd.id}/offers/${f.offer_id}/accept`, null, rd.token);
const res = await fetch(`${U}/orders/${o.id}/track`, { headers: { Authorization: `Bearer ${C.token}` } });
(async () => { const d = new TextDecoder(); for await (const c of res.body) console.log(d.decode(c).trim()); })();
await sleep(500);
for (const d of [0.015, 0.01, 0.005]) { await ping(d); await sleep(1000); }
await call('POST', `/orders/${o.id}/status`, { status: 'PICKED_UP' }, rd.token);
await ping(0.002); await sleep(500);
await call('POST', `/orders/${o.id}/status`, { status: 'DELIVERED' }, rd.token);
await sleep(500);