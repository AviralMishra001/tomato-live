import { Router } from 'express';
import argon2 from 'argon2';
import { z } from 'zod';
import { pool, tx } from '../../db/pool.js';
import { sign } from '../../middleware/auth.js';
import { AppError } from '../../lib/errors.js';

export const authRouter = Router();
const creds = z.object({ email: z.string().email().toLowerCase(), password: z.string().min(8).max(100) });

authRouter.post('/register', async (req, res) => {
  const b = creds.extend({ role: z.enum(['customer', 'restaurant', 'rider']) }).parse(req.body);
  const hash = await argon2.hash(b.password);
  const id = await tx(async c => {
    const { rows } = await c.query(
      'INSERT INTO users(role,email,password_hash) VALUES($1,$2,$3) RETURNING id',
      [b.role, b.email, hash]);
    if (b.role === 'rider')
      await c.query('INSERT INTO riders(id,capacity) VALUES($1,2)', [rows[0].id]);
    return rows[0].id as string;
  });
  res.status(201).json({ id, token: sign(id, b.role) });
});

authRouter.post('/login', async (req, res) => {
  const b = creds.parse(req.body);
  const { rows: [u] } = await pool.query(
    'SELECT id,role,password_hash FROM users WHERE email=$1', [b.email]);
  if (!u || !(await argon2.verify(u.password_hash, b.password)))
    throw new AppError(401, 'UNAUTHORIZED', 'Wrong email or password');
  res.json({ id: u.id, token: sign(u.id, u.role) });
});