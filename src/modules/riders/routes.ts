import { Router } from 'express';
import { z } from 'zod';
import { pool, tx } from '../../db/pool.js';
import { redis } from '../../lib/redis.js';
import { auth } from '../../middleware/auth.js';
import { AppError } from '../../lib/errors.js';

export const ridersRouter = Router();
const id = z.string().uuid();
const own = (req: any, res: any) => {
  const rid = id.parse(req.params.id);
  if (res.locals.user.role !== 'admin' && rid !== res.locals.user.id)
    throw new AppError(403, 'FORBIDDEN', 'Not your resource');
  return rid;
};

ridersRouter.post('/:id/location', auth('rider'), async (req, res) => {
  const rid = own(req, res);
  const b = z.object({
    lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  }).parse(req.body);
  await redis.pipeline()
    .geoadd('riders:geo', b.lng, b.lat, rid)
    .zadd('riders:seen', Date.now(), rid).exec();
  const oids = await redis.smembers(`rider:orders:${rid}`);
  if (oids.length) {
    const p = redis.pipeline();
    for (const o of oids) p.publish(`order:${o}`, JSON.stringify({ type: 'location', lat: b.lat, lng: b.lng }));
    await p.exec();
  }
  res.status(202).json({ ok: true });
});

ridersRouter.get('/:id/offers', auth('rider', 'admin'), async (req, res) => {
  const rid = own(req, res);
  const { rows } = await pool.query(
    `SELECT id offer_id, order_id FROM offers
     WHERE rider_id=$1 AND status='PENDING' AND expires_at>now() ORDER BY expires_at`, [rid]);
  res.json({ offers: rows });
});

ridersRouter.post('/:id/offers/:offerId/accept', auth('rider'), async (req, res) => {
  const rid = own(req, res);
  const oid = id.parse(req.params.offerId);
  const out = await tx(async c => {
    const { rows: [f] } = await c.query(
      'SELECT order_id FROM offers WHERE id=$1 AND rider_id=$2', [oid, rid]);
    if (!f) throw new AppError(404, 'NOT_FOUND', 'Offer not found');
    await c.query('SELECT 1 FROM orders WHERE id=$1 FOR UPDATE', [f.order_id]);
    const u = await c.query(
      `UPDATE offers SET status='ACCEPTED'
       WHERE id=$1 AND status='PENDING' AND expires_at>now()`, [oid]);
    if (u.rowCount) {
      await c.query('UPDATE orders SET rider_id=$2 WHERE id=$1', [f.order_id, rid]);
      await c.query('INSERT INTO order_events(order_id,type,detail) VALUES($1,$2,$3)',
        [f.order_id, 'RIDER_ASSIGNED', { rider_id: rid }]);
    } else {
      const { rows: [cur] } = await c.query('SELECT status FROM offers WHERE id=$1', [oid]);
      if (cur.status !== 'ACCEPTED')
        throw new AppError(409, 'OFFER_NOT_AVAILABLE', 'Offer expired or no longer valid');
    }
    return { order_id: f.order_id, offer_id: oid, status: 'ACCEPTED' };
  });
  await redis.sadd(`rider:orders:${rid}`, out.order_id);
  await redis.publish(`order:${out.order_id}`, JSON.stringify({ type: 'assigned', rider_id: rid }));
  res.json(out);
});