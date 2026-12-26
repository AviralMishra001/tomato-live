import { createHmac, randomUUID } from 'node:crypto';
import { pool } from '../../db/pool.js';
import { env } from '../../lib/env.js';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
type P = { lat: number; lng: number };
let running = 0;

export async function startDemo() {
  if (running >= 5) throw new Error('busy');
  const base = `http://127.0.0.1:${env.PORT}/api`;
  const call = async (method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    });
    return { b: (await r.json().catch(() => ({}))) as any };
  };

  const near = { lat: 26.45 + (Math.random() - 0.5) * 0.2, lng: 80.33 + (Math.random() - 0.5) * 0.2 };
  const a = (await call('POST', '/eval/actors', { riders: 1, restaurants: 1, customers: 1, near, rider_capacity: 2 })).b;
  const [rider, rest, cust] = [a.riders[0], a.restaurants[0], a.customers[0]];
  const { rows } = await pool.query('SELECT id,lat,lng FROM users WHERE id = ANY($1::uuid[])', [[rest.id, cust.id]]);
  const at = (id: string): P => { const r = rows.find(x => x.id === id); return { lat: r.lat, lng: r.lng }; };
  const R = at(rest.id), D = at(cust.id);

  const total = 349;
  const o = (await call('POST', '/orders', { restaurant_id: rest.id, total }, cust.token,
    { 'Idempotency-Key': randomUUID() })).b;
  const raw = JSON.stringify({ id: randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: total } });
  const t = Math.floor(Date.now() / 1000);
  await fetch(base + '/payments/webhook', {
    method: 'POST', body: raw,
    headers: { 'X-Signature': `t=${t},v1=${createHmac('sha256', env.WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex')}` },
  });

  const run = async () => {
    running++;
    try {
      let pos: P = { lat: R.lat + 0.012, lng: R.lng + 0.01 };
      const ping = () => call('POST', `/riders/${rider.id}/location`, pos, rider.token);
      await ping();
      await sleep(2500);
      await call('POST', `/orders/${o.id}/status`, { status: 'ACCEPTED' }, rest.token);
      await sleep(3000);
      await call('POST', `/orders/${o.id}/status`, { status: 'READY' }, rest.token);
      let offer: any;
      for (let i = 0; i < 40 && !offer; i++) {
        await sleep(1000);
        await ping();
        offer = (await call('GET', `/riders/${rider.id}/offers`, undefined, rider.token)).b.offers?.[0];
      }
      if (!offer) return;
      await call('POST', `/riders/${rider.id}/offers/${offer.offer_id}/accept`, undefined, rider.token);
      const move = async (to: P, steps: number) => {
        const from = { ...pos };
        for (let i = 1; i <= steps; i++) {
          pos = { lat: from.lat + (to.lat - from.lat) * i / steps, lng: from.lng + (to.lng - from.lng) * i / steps };
          await ping();
          await sleep(1500);
        }
      };
      await move(R, 6);
      await call('POST', `/orders/${o.id}/status`, { status: 'PICKED_UP' }, rider.token);
      await move(D, 8);
      await call('POST', `/orders/${o.id}/status`, { status: 'DELIVERED' }, rider.token);
    } catch (e) { console.error('demo failed', (e as Error).message); }
    finally { running--; }
  };
  void run();
  return { order_id: o.id as string, token: cust.token as string, restaurant: R, drop: D };
}