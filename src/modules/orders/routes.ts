import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool, tx } from '../../db/pool.js';
import { auth } from '../../middleware/auth.js';
import { AppError } from '../../lib/errors.js';
import { queueDispatch } from '../../lib/queue.js';
import { redis } from '../../lib/redis.js';

export const ordersRouter = Router();
const id = z.string().uuid();
const create = z.object({
  restaurant_id: id,
  total: z.number().int().positive().max(1_000_000),
  items: z.array(z.unknown()).max(50).optional(),
  drop: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
});
const view = (o: any) => ({
  id: o.id, status: o.status, total: o.total, restaurant_id: o.restaurant_id,
  rider_id: o.rider_id, paid: !!o.paid_at, created_at: o.created_at,
});

ordersRouter.post('/', auth('customer'), async (req, res) => {
  const key = z.string().min(1).max(200).parse(req.get('Idempotency-Key'));
  const b = create.parse(req.body);
  const hash = createHash('sha256').update(JSON.stringify(b)).digest('hex');
  const user = res.locals.user;

  const { rows: [r] } = await pool.query(
    "SELECT 1 FROM users WHERE id=$1 AND role='restaurant'", [b.restaurant_id]);
  if (!r) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');

  const { rows: [made] } = await pool.query(
    `INSERT INTO orders(customer_id,restaurant_id,total,idem_key,request_hash,drop_lat,drop_lng)
     SELECT $1,$2,$3,$4,$5,COALESCE($6,lat),COALESCE($7,lng) FROM users WHERE id=$1
     ON CONFLICT (customer_id,idem_key) DO NOTHING RETURNING *`,
    [user.id, b.restaurant_id, b.total, key, hash, b.drop?.lat ?? null, b.drop?.lng ?? null]);
  if (made) { res.status(201).json(view(made)); return; }

  const { rows: [old] } = await pool.query(
    'SELECT * FROM orders WHERE customer_id=$1 AND idem_key=$2', [user.id, key]);
  if (old.request_hash !== hash)
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Key reused with a different body');
  res.json(view(old));
});

const canSee = (u: any, o: any) =>
  u.role === 'admin' || [o.customer_id, o.restaurant_id, o.rider_id].includes(u.id);

ordersRouter.get('/:id', auth('customer', 'restaurant', 'rider', 'admin'), async (req, res) => {
  const { rows: [o] } = await pool.query('SELECT * FROM orders WHERE id=$1', [id.parse(req.params.id)]);
  if (!o || !canSee(res.locals.user, o)) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  res.json(view(o));
});

const next: Record<string, string[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'], ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'], PICKED_UP: ['DELIVERED'],
  DELIVERED: [], CANCELLED: [],
};

function allowed(role: string, from: string, to: string) {
  if (to === 'CANCELLED')
    return role === 'admin' || (role === 'restaurant' && from !== 'READY')
      || (role === 'customer' && from === 'PLACED');
  if (to === 'ACCEPTED' || to === 'READY') return role === 'restaurant';
  return role === 'rider';
}

ordersRouter.post('/:id/status', auth('customer', 'restaurant', 'rider', 'admin'), async (req, res) => {
  const orderId = id.parse(req.params.id);
  const { status: to } = z.object({
    status: z.enum(['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
  }).parse(req.body);
  const user = res.locals.user;

  const out = await tx(async c => {
    const { rows: [o] } = await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
    if (!o || !canSee(user, o)) throw new AppError(404, 'NOT_FOUND', 'Order not found');
    if (o.status === to) {
      if (!allowed(user.role, o.status, to)) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
      return o;
    }
    if (!next[o.status].includes(to))
      throw new AppError(409, 'ILLEGAL_TRANSITION', `${o.status} -> ${to} is not allowed`);
    if (!allowed(user.role, o.status, to)) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
    if (to === 'ACCEPTED' && !o.paid_at)
      throw new AppError(409, 'PAYMENT_REQUIRED', 'Order is not paid yet');

    if (to === 'CANCELLED') {
      const { rows } = await c.query(
        `UPDATE offers SET status='CANCELLED'
         WHERE order_id=$1 AND status IN ('PENDING','ACCEPTED') RETURNING rider_id`, [orderId]);
      for (const x of rows)
        await c.query('UPDATE riders SET active_load=active_load-1 WHERE id=$1', [x.rider_id]);
    }
    if (to === 'DELIVERED')
      await c.query('UPDATE riders SET active_load=active_load-1 WHERE id=$1', [o.rider_id]);

    const { rows: [u] } = await c.query(
      'UPDATE orders SET status=$2 WHERE id=$1 RETURNING *', [orderId, to]);
    await c.query('INSERT INTO order_events(order_id,type) VALUES($1,$2)', [orderId, to]);
    return u;
  });
    if (to === 'READY') await queueDispatch(orderId);
    await redis.publish(`order:${orderId}`, JSON.stringify({ type: 'status', status: out.status, rider_id: out.rider_id }));
    if ((to === 'DELIVERED' || to === 'CANCELLED') && out.rider_id)
     await redis.srem(`rider:orders:${out.rider_id}`, orderId);
    res.json(view(out));
});