import { Router } from 'express';
import { z } from 'zod';
import { tx } from '../../db/pool.js';
import { sign, type Role } from '../../middleware/auth.js';
import { AppError } from '../../lib/errors.js';
import { startDemo } from './demo.js';

export const evalRouter = Router();
const count = z.number().int().min(0).max(500).default(0);
const body = z.object({
  riders: count, restaurants: count, customers: count,
  near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  rider_capacity: z.number().int().min(1).max(10).default(2),
});

evalRouter.post('/actors', async (req, res) => {
  const b = body.parse(req.body);
  const out = await tx(async c => {
    const make = async (role: Role, n: number) => {
      const list: { id: string; token: string }[] = [];
      for (let i = 0; i < n; i++) {
        const { rows } = await c.query(
          'INSERT INTO users(role,lat,lng) VALUES($1,$2,$3) RETURNING id',
          [role, b.near.lat + (Math.random() - 0.5) * 0.01, b.near.lng + (Math.random() - 0.5) * 0.01]);
        list.push({ id: rows[0].id, token: sign(rows[0].id, role) });
      }
      return list;
    };
    const riders = await make('rider', b.riders);
    for (const r of riders)
      await c.query('INSERT INTO riders(id,capacity) VALUES($1,$2)', [r.id, b.rider_capacity]);
    return {
      riders: riders.map(r => ({ ...r, capacity: b.rider_capacity })),
      restaurants: await make('restaurant', b.restaurants),
      customers: await make('customer', b.customers),
    };
  });
  res.status(201).json(out);
});
evalRouter.post('/demo', async (_req, res) => {
  try { res.status(201).json(await startDemo()); }
  catch (e) { console.error(e); throw new AppError(503, 'DEMO_FAILED', 'Demo could not start, try again'); }
});