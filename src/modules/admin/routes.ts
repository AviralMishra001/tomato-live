import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { auth } from '../../middleware/auth.js';
import { AppError } from '../../lib/errors.js';
import { analyze } from '../support/delay.js';
import { surgeLevel } from '../../lib/surge.js';

export const adminRouter = Router();
adminRouter.use(auth('admin'));

adminRouter.get('/orders/:id/timeline', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const analysis = await analyze(id);
  if (!analysis) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  const events = (await pool.query('SELECT type,detail,at FROM order_events WHERE order_id=$1 ORDER BY id', [id])).rows;
  const offers = (await pool.query(
    'SELECT id,rider_id,status,expires_at FROM offers WHERE order_id=$1 ORDER BY expires_at', [id])).rows;
  res.json({ analysis, events, offers });
});

adminRouter.get('/delays', async (_req, res) => {
  const { rows } = await pool.query(
    "SELECT id FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED') ORDER BY created_at LIMIT 100");
  const counts: Record<string, number> = {};
  const delayed: any[] = [];
  for (const r of rows) {
    const a = await analyze(r.id);
    if (!a) continue;
    counts[a.delay_reason] = (counts[a.delay_reason] ?? 0) + 1;
    if (a.delayed) delayed.push({
      order_id: a.order_id, status: a.status, delay_reason: a.delay_reason, minutes_in_stage: a.minutes_in_stage,
    });
  }
  res.json({ active_orders: rows.length, counts, delayed });
});

adminRouter.get('/surge', async (_req, res) => { res.json(await surgeLevel()); });