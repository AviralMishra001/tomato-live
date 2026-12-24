import { pool } from '../db/pool.js';
import { redis } from './redis.js';

type Surge = { waiting_orders: number; online_riders: number; ratio: number; multiplier: number };
let cache: { at: number; v: Surge } | null = null;

export async function surgeLevel(): Promise<Surge> {
  if (cache && Date.now() - cache.at < 2000) return cache.v;
  const { rows: [q] } = await pool.query(
    "SELECT count(*)::int n FROM orders WHERE status='READY' AND rider_id IS NULL");
  const online = await redis.zcount('riders:seen', Date.now() - 60_000, '+inf');
  const ratio = q.n / Math.max(online, 1);
  const v = {
    waiting_orders: q.n, online_riders: online, ratio: Math.round(ratio * 100) / 100,
    multiplier: ratio >= 2 ? 2 : ratio >= 1 ? 1.5 : 1,
  };
  cache = { at: Date.now(), v };
  return v;
}