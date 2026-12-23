import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { redis, mkRedis } from '../../lib/redis.js';
import { auth } from '../../middleware/auth.js';
import { AppError } from '../../lib/errors.js';
import { etaSeconds } from '../../lib/eta.js';

export const trackRouter = Router();
type Ev = { type: string; [k: string]: any };
const clients = new Map<string, Set<(e: Ev) => void>>();
const sub = mkRedis();
sub.psubscribe('order:*');
sub.on('pmessage', (_p, ch, msg) => clients.get(ch.slice(6))?.forEach(fn => fn(JSON.parse(msg))));

// EventSource can't send headers, so allow ?token= here only
const sseToken: RequestHandler = (req, _res, next) => {
  if (!req.headers.authorization && typeof req.query.token === 'string')
    req.headers.authorization = `Bearer ${req.query.token}`;
  next();
};

trackRouter.get('/:id/track', sseToken, auth('customer', 'restaurant', 'rider', 'admin'), async (req, res) => {
  const orderId = z.string().uuid().parse(req.params.id);
  const u = res.locals.user;
  const { rows: [o] } = await pool.query(
    `SELECT o.*, r.lat rlat, r.lng rlng FROM orders o
     JOIN users r ON r.id=o.restaurant_id WHERE o.id=$1`, [orderId]);
  if (!o || !(u.role === 'admin' || [o.customer_id, o.restaurant_id, o.rider_id].includes(u.id)))
    throw new AppError(404, 'NOT_FOUND', 'Order not found');

  let status: string = o.status, riderId: string | null = o.rider_id;
  let pos: { lat: number; lng: number } | null = null;
  const snap = () => ({
    order_id: orderId, status, rider_id: riderId, rider_location: pos,
    eta_seconds: etaSeconds(pos, status, { lat: o.rlat, lng: o.rlng }, { lat: o.drop_lat, lng: o.drop_lng }),
  });
  const send = (name: string) => res.write(`event: ${name}\ndata: ${JSON.stringify(snap())}\n\n`);
  const done = () => status === 'DELIVERED' || status === 'CANCELLED';

  const handle = (e: Ev) => {
    if (e.type === 'status') { status = e.status; riderId = e.rider_id ?? riderId; send('status'); if (done()) end(); }
    else if (e.type === 'assigned') { riderId = e.rider_id; send('assigned'); }
    else if (e.type === 'location') { pos = { lat: e.lat, lng: e.lng }; send('location'); }
  };
  const set = clients.get(orderId) ?? new Set();
  set.add(handle); clients.set(orderId, set);
  const hb = setInterval(() => res.write(': ping\n\n'), 15000);
  const end = () => {
    clearInterval(hb); set.delete(handle);
    if (!set.size && clients.get(orderId) === set) clients.delete(orderId);
    res.end();
  };
  req.on('close', end);

  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  if (riderId) {
    const [p] = await redis.geopos('riders:geo', riderId);
    if (p && !pos) pos = { lng: Number(p[0]), lat: Number(p[1]) };
  }
  send('snapshot');
  if (done()) end();
});