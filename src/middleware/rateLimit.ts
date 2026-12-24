import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { redis } from '../lib/redis.js';
import { env } from '../lib/env.js';
import { AppError } from '../lib/errors.js';

export function limit(name: string, max: number, windowSec = 60, by: 'user' | 'ip' = 'user'): RequestHandler {
  return async (req, res, next) => {
    if (env.RATE_LIMIT_DISABLED === 'true') { next(); return; }
    let id = `ip:${req.ip}`;
    if (by === 'user') {
      const raw = (req.headers.authorization ?? '').replace('Bearer ', '') || String(req.query.token ?? '');
      try {
        const p = jwt.verify(raw, env.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
        id = `u:${p.sub}`;
      } catch { /* bad token: fall back to IP */ }
    }
    try {
      const key = `rl:${name}:${id}:${Math.floor(Date.now() / 1000 / windowSec)}`;
      const n = await redis.incr(key);
      if (n === 1) await redis.expire(key, windowSec * 2);
      res.set('X-RateLimit-Limit', String(max));
      res.set('X-RateLimit-Remaining', String(Math.max(0, max - n)));
      if (n > max) {
        res.set('Retry-After', String(windowSec));
        next(new AppError(429, 'RATE_LIMITED', 'Too many requests'));
        return;
      }
    } catch { /* fail open if Redis is down */ }
    next();
  };
}