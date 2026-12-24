import { Worker } from 'bullmq';
import { pool, tx } from '../db/pool.js';
import { redis, mkRedis } from '../lib/redis.js';
import { queueDispatch, queueExpire } from '../lib/queue.js';
import { surgeLevel } from '../lib/surge.js'; // surge
import { env } from '../lib/env.js';

async function dispatch(orderId: string) {
  const { rows: [o] } = await pool.query(
    `SELECT o.status, o.rider_id, COALESCE(u.lat,o.drop_lat) lat, COALESCE(u.lng,o.drop_lng) lng
     FROM orders o JOIN users u ON u.id=o.restaurant_id WHERE o.id=$1`, [orderId]);
  if (!o || o.status !== 'READY' || o.rider_id || o.lat == null) return;

  const sg = await surgeLevel(); // surge: busy city means wider search radius
  const ids = await redis.call('GEOSEARCH', 'riders:geo', 'FROMLONLAT', o.lng, o.lat,
    'BYRADIUS', env.DISPATCH_RADIUS_KM * sg.multiplier, 'km', 'ASC', 'COUNT', 30) as string[];
  if (!ids.length) return;
  const seen = await redis.call('ZMSCORE', 'riders:seen', ...ids) as (string | null)[];
  const cutoff = Date.now() - 60_000;

  for (let i = 0; i < ids.length; i++) {
    if (!seen[i] || Number(seen[i]) < cutoff) continue;
    const rid = ids[i];
    const r = await tx(async c => {
      await c.query('SELECT 1 FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
      const { rows: [s] } = await c.query('SELECT status,rider_id FROM orders WHERE id=$1', [orderId]);
      if (s.status !== 'READY' || s.rider_id) return 'stop';
      const live = await c.query(
        "SELECT 1 FROM offers WHERE order_id=$1 AND status IN ('PENDING','ACCEPTED')", [orderId]);
      if (live.rowCount) return 'stop';
      const tried = await c.query('SELECT 1 FROM offers WHERE order_id=$1 AND rider_id=$2', [orderId, rid]);
      if (tried.rowCount) return 'skip';
      const load = await c.query(
        'UPDATE riders SET active_load=active_load+1 WHERE id=$1 AND active_load<capacity', [rid]);
      if (!load.rowCount) return 'skip';
      const { rows: [f] } = await c.query(
        `INSERT INTO offers(order_id,rider_id,expires_at)
         VALUES($1,$2,now()+interval '30 seconds') RETURNING id`, [orderId, rid]);
      await c.query('INSERT INTO order_events(order_id,type,detail) VALUES($1,$2,$3)',
        [orderId, 'OFFERED', { rider_id: rid, surge: sg.multiplier }]); // surge
      return f.id as string;
    });
    if (r === 'stop') return;
    if (r !== 'skip') { await queueExpire(r); return; }
  }
}

async function expire(offerId: string) {
  const orderId = await tx(async c => {
    const { rows: [f] } = await c.query(
      `UPDATE offers SET status='EXPIRED'
       WHERE id=$1 AND status='PENDING' AND expires_at<=now() RETURNING rider_id,order_id`, [offerId]);
    if (!f) return null;
    await c.query('UPDATE riders SET active_load=active_load-1 WHERE id=$1', [f.rider_id]);
    await c.query('INSERT INTO order_events(order_id,type,detail) VALUES($1,$2,$3)',
      [f.order_id, 'OFFER_EXPIRED', { rider_id: f.rider_id }]);
    return f.order_id as string;
  });
  if (orderId) await queueDispatch(orderId);
}

async function sweep() {
  const { rows: stale } = await pool.query(
    "SELECT id FROM offers WHERE status='PENDING' AND expires_at<=now()");
  for (const s of stale) await expire(s.id);
  const { rows } = await pool.query(
    `SELECT id FROM orders o WHERE status='READY' AND rider_id IS NULL AND NOT EXISTS
     (SELECT 1 FROM offers f WHERE f.order_id=o.id AND f.status IN ('PENDING','ACCEPTED'))
     ORDER BY o.created_at`); // surge: oldest orders first
  for (const r of rows) await queueDispatch(r.id);
  const old = await redis.zrangebyscore('riders:seen', '-inf', Date.now() - 60_000);
  if (old.length) await redis.pipeline().zrem('riders:seen', ...old).zrem('riders:geo', ...old).exec();
}

export function startWorker() {
  new Worker('dispatch', async job => {
    if (job.name === 'dispatch') await dispatch(job.data.orderId);
    else await expire(job.data.offerId);
  }, { connection: mkRedis(), concurrency: 10 })
    .on('failed', (_j, e) => console.error('job failed', e.message));
  setInterval(() => sweep().catch(e => console.error('sweep', e.message)), 5000);
}