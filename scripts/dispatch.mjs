import { createHmac, randomUUID } from 'node:crypto';
const U = 'http://localhost:3000/api';
const j = async (m, p, b, t, h = {}) => {
  const r = await fetch(U + p, { method: m, body: b && JSON.stringify(b),
    headers: { 'Content-Type': 'application/json', ...(t && { Authorization: `Bearer ${t}` }), ...h } });
  return { s: r.status, b: await r.json() };
};
const a = (await j('POST', '/eval/actors', { riders: 2, restaurants: 1, customers: 1, near: { lat: 26.45, lng: 80.33 } })).b;
const R = a.restaurants[0], C = a.customers[0], ids = [];
for (const r of a.riders) await j('POST', `/riders/${r.id}/location`, { lat: 26.451, lng: 80.331 }, r.token);
for (let i = 0; i < 3; i++) {
  const o = (await j('POST', '/orders', { restaurant_id: R.id, total: 100 }, C.token, { 'Idempotency-Key': randomUUID() })).b;
  const ev = { id: randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: 100 } };
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', process.env.WEBHOOK_SECRET).update(`${t}.${JSON.stringify(ev)}`).digest('hex');
  await fetch(U + '/payments/webhook', { method: 'POST', body: JSON.stringify(ev), headers: { 'X-Signature': `t=${t},v1=${v1}` } });
  await j('POST', `/orders/${o.id}/status`, { status: 'ACCEPTED' }, R.token);
  await j('POST', `/orders/${o.id}/status`, { status: 'READY' }, R.token);
  ids.push(o.id);
}
await new Promise(r => setTimeout(r, 4000));
for (const r of a.riders) {
  const { b } = await j('GET', `/riders/${r.id}/offers`, null, r.token);
  console.log('rider', r.id.slice(0, 6), 'offers', b.offers.length);
  for (const f of b.offers)
    console.log('  accept', (await j('POST', `/riders/${r.id}/offers/${f.offer_id}/accept`, null, r.token)).s);
}
for (const id of ids) {
  const { b } = await j('GET', `/orders/${id}`, null, C.token);
  console.log(id.slice(0, 6), b.status, b.rider_id?.slice(0, 6));
}