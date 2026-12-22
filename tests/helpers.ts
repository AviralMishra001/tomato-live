import { createHmac, randomUUID } from 'node:crypto';
export const U = process.env.API ?? 'http://localhost:3000/api';
export const SECRET = process.env.WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function call(method: string, path: string, body?: any, token?: string, headers: any = {}) {
  const r = await fetch(U + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...headers },
  });
  return { s: r.status, b: (await r.json()) as any };
}

export async function webhook(ev: any, opts: { secret?: string; t?: number } = {}) {
  const raw = JSON.stringify(ev);
  const t = opts.t ?? Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', opts.secret ?? SECRET).update(`${t}.${raw}`).digest('hex');
  const r = await fetch(U + '/payments/webhook', {
    method: 'POST', body: raw, headers: { 'X-Signature': `t=${t},v1=${v1}` },
  });
  return { s: r.status, b: (await r.json()) as any };
}

// random location per test, so old riders in Redis can't interfere
export async function setup(riders: number, capacity = 2) {
  const near = { lat: 10 + Math.random() * 60, lng: 10 + Math.random() * 100 };
  const a = (await call('POST', '/eval/actors',
    { riders, restaurants: 1, customers: 1, near, rider_capacity: capacity })).b;
  for (const r of a.riders) await call('POST', `/riders/${r.id}/location`, near, r.token);
  return { a, R: a.restaurants[0], C: a.customers[0] };
}

export async function newOrder(R: any, C: any, total = 100) {
  const o = (await call('POST', '/orders', { restaurant_id: R.id, total }, C.token,
    { 'Idempotency-Key': randomUUID() })).b;
  await webhook({ id: randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: total } });
  return o.id as string;
}

export async function readyOrder(R: any, C: any) {
  const id = await newOrder(R, C);
  await call('POST', `/orders/${id}/status`, { status: 'ACCEPTED' }, R.token);
  await call('POST', `/orders/${id}/status`, { status: 'READY' }, R.token);
  return id;
}

export const offersOf = async (r: any) =>
  (await call('GET', `/riders/${r.id}/offers`, undefined, r.token)).b.offers as any[];