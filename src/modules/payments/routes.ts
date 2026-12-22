import express, { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { tx } from '../../db/pool.js';
import { env } from '../../lib/env.js';
import { AppError } from '../../lib/errors.js';

export const paymentsRouter = Router();
const event = z.object({
  id: z.string().min(1).max(200),
  type: z.literal('payment.succeeded'),
  data: z.object({ order_id: z.string().uuid(), amount: z.number() }),
});

paymentsRouter.post('/webhook', express.raw({ type: '*/*', limit: '100kb' }), async (req, res) => {
  const m = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(req.get('X-Signature') ?? '');
  if (!m || !Buffer.isBuffer(req.body)) throw new AppError(401, 'BAD_SIGNATURE', 'Invalid signature');
  const [, t, sig] = m;
  const want = createHmac('sha256', env.WEBHOOK_SECRET).update(`${t}.`).update(req.body).digest();
  if (!timingSafeEqual(want, Buffer.from(sig, 'hex')) || Math.abs(Date.now() / 1000 - Number(t)) > 300)
    throw new AppError(401, 'BAD_SIGNATURE', 'Invalid signature');

  let json: unknown;
  try { json = JSON.parse(req.body.toString()); }
  catch { throw new AppError(400, 'VALIDATION', 'Invalid JSON'); }
  const e = event.parse(json);

  const duplicate = await tx(async c => {
    const ins = await c.query(
      'INSERT INTO payment_events(id) VALUES($1) ON CONFLICT DO NOTHING', [e.id]);
    if (!ins.rowCount) return true;
    const { rows: [o] } = await c.query(
      'SELECT total,status FROM orders WHERE id=$1 FOR UPDATE', [e.data.order_id]);
    if (!o) throw new AppError(404, 'NOT_FOUND', 'Order not found');
    if (o.total !== e.data.amount) throw new AppError(400, 'AMOUNT_MISMATCH', 'Wrong amount');
    if (o.status !== 'CANCELLED')
      await c.query('UPDATE orders SET paid_at=COALESCE(paid_at,now()) WHERE id=$1', [e.data.order_id]);
    return false;
  });
  res.json({ received: true, duplicate });
});