import { createHmac, randomUUID } from 'node:crypto';
const url = 'http://localhost:3000/api';
const call = async (path, body, headers = {}) => {
  const raw = JSON.stringify(body);
  const r = await fetch(url + path, { method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', ...headers } });
  const out = await r.json();
  console.log(r.status, path, JSON.stringify(out).slice(0, 120));
  return out;
};
const a = await call('/eval/actors', { riders: 1, restaurants: 1, customers: 1, near: { lat: 26.45, lng: 80.33 } });
const bearer = x => ({ Authorization: `Bearer ${x.token}` });
const order = await call('/orders', { restaurant_id: a.restaurants[0].id, total: 250 },
  { ...bearer(a.customers[0]), 'Idempotency-Key': randomUUID() });
const ev = { id: randomUUID(), type: 'payment.succeeded', data: { order_id: order.id, amount: 250 } };
const t = Math.floor(Date.now() / 1000);
const v1 = createHmac('sha256', process.env.WEBHOOK_SECRET).update(`${t}.${JSON.stringify(ev)}`).digest('hex');
await call('/payments/webhook', ev, { 'X-Signature': `t=${t},v1=${v1}` });
for (const status of ['ACCEPTED', 'READY'])
  await call(`/orders/${order.id}/status`, { status }, bearer(a.restaurants[0]));