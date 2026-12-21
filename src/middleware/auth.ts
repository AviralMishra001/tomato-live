import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../lib/env.js';
import { AppError } from '../lib/errors.js';

export type Role = 'customer' | 'restaurant' | 'rider' | 'admin';

export const sign = (id: string, role: Role) =>
  jwt.sign({ role }, env.JWT_SECRET, { subject: id, expiresIn: '7d', algorithm: 'HS256' });

export const auth = (...roles: Role[]): RequestHandler => (req, res, next) => {
  const token = req.headers.authorization?.replace('Bearer ', '') ?? '';
  let p: jwt.JwtPayload;
  try {
    p = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or missing token');
  }
  if (!roles.includes(p.role)) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
  res.locals.user = { id: p.sub, role: p.role };
  next();
};