import { createHmac, randomUUID } from 'node:crypto';
const U = process.env.API ?? 'http://localhost:3000/api';
const SECRET = process.env.WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';
const RIDERS = 100, ORDERS = 200, SPREAD = 120_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const call = async (m, p, b, t, h = {}) => {
  const r = await fetch(U + p, { method: m, body: b && JSON.stringify(b),
    headers: { 'Content-Type': 'application/json', ...(t && { Authorization: `Bearer ${t}` }), ...h } });
  return { s: r.status, b: await r.json().catch(() => ({})) };
};
const near = { lat: 26.45, lng: 80.33 };
const a = (await call('POST', '/eval/actors',
  { riders: RIDERS, restaurants: 5, customers: 20, near, rider_capacity: 2 })).b;
const stop = Date.now() + SPREAD + 60_000;
const acceptedBy = new Map(), mine = [];
let accepted = 0, late = 0;

async function rider(r) {
  const pos = { lat: near.lat + rnd(-0.005, 0.005), lng: near.lng + rnd(-0.005, 0.005) };
  const busy = new Set();
  let last = 0;
  const trip = async id => {
    await sleep(rnd(3000, 8000));
    await call('POST', `/orders/${id}/status`, { status: 'PICKED_UP' }, r.token);
    await sleep(rnd(3000, 8000));
    await call('POST', `/orders/${id}/status`, { status: 'DELIVERED' }, r.token);
  };
  while (Date.now() < stop) {
    if (Date.now() - last >= 5000) {
      last = Date.now(); pos.lat += rnd(-0.0004, 0.0004); pos.lng += rnd(-0.0004, 0.0004);
      await call('POST', `/riders/${r.id}/location`, pos, r.token);
    }
    const { b } = await call('GET', `/riders/${r.id}/offers`, undefined, r.token);
    for (const f of b.offers ?? []) {
      if (busy.has(f.offer_id)) continue;
      busy.add(f.offer_id);
      const x = await call('POST', `/riders/${r.id}/offers/${f.offer_id}/accept`, undefined, r.token);
      if (x.s === 200) {
        accepted++;
        if (!acceptedBy.has(f.order_id)) acceptedBy.set(f.order_id, new Set());
        acceptedBy.get(f.order_id).add(r.id);
        trip(f.order_id);
      } else if (x.s === 409) late++;
    }
    await sleep(2000);
  }
}

async function order(i) {
  await sleep(Math.random() * SPREAD);
  const R = a.restaurants[i % 5], C = a.customers[i % 20], total = 100 + i;
  const o = (await call('POST', '/orders', { restaurant_id: R.id, total }, C.token,
    { 'Idempotency-Key': randomUUID() })).b;
  mine.push({ id: o.id, token: C.token });
  const raw = JSON.stringify({ id: randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: total } });
  const t = Math.floor(Date.now() / 1000);
  await fetch(U + '/payments/webhook', { method: 'POST', body: raw,
    headers: { 'X-Signature': `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')}` } });
  await call('POST', `/orders/${o.id}/status`, { status: 'ACCEPTED' }, R.token);
  await call('POST', `/orders/${o.id}/status`, { status: 'READY' }, R.token);
}

console.log('running, takes about 3 minutes');
await Promise.all([...a.riders.map(rider), ...Array.from({ length: ORDERS }, (_, i) => order(i))]);
await sleep(15000);
const tally = {};
for (const o of mine) {
  const s = (await call('GET', `/orders/${o.id}`, undefined, o.token)).b.status;
  tally[s] = (tally[s] ?? 0) + 1;
}
const doubles = [...acceptedBy.values()].filter(s => s.size > 1).length;
console.log({ orders: mine.length, accepted, late409: late, doubleAssigned: doubles, tally });