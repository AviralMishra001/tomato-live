import { pool } from '../../db/pool.js';
import { redis } from '../../lib/redis.js';
import { etaSeconds } from '../../lib/eta.js';

export const EXPLAIN: Record<string, string> = {
  ON_TRACK: 'It is not delayed right now.',
  PAYMENT_PENDING: 'Payment has not been confirmed yet, so the restaurant has not been notified.',
  RESTAURANT_SLOW: 'The restaurant is taking longer than usual to accept or prepare it.',
  NO_RIDER_AVAILABLE: 'The food is ready but no rider has accepted yet. We are offering it to nearby riders.',
  RIDER_SLOW_TO_PICKUP: 'A rider is assigned but has not picked it up yet.',
  TRANSIT_DELAY: 'The rider has been on the way longer than expected.',
  DELIVERED: 'The order was delivered.',
  CANCELLED: 'The order was cancelled.',
};
const MIN = 60_000;

export async function analyze(orderId: string) {
  const { rows: [o] } = await pool.query(
    `SELECT o.*, r.lat rlat, r.lng rlng FROM orders o
     JOIN users r ON r.id=o.restaurant_id WHERE o.id=$1`, [orderId]);
  if (!o) return null;
  const { rows: ev } = await pool.query('SELECT type, at FROM order_events WHERE order_id=$1 ORDER BY id', [orderId]);
  const at = (t: string) => {
    const e = [...ev].reverse().find(x => x.type === t);
    return e ? new Date(e.at).getTime() : null;
  };
  const now = Date.now(), created = new Date(o.created_at).getTime();
  const paid = o.paid_at ? new Date(o.paid_at).getTime() : null;
  let reason = 'ON_TRACK', since = created;

  switch (o.status) {
    case 'PLACED':
      if (!paid) { if (now - created > 2 * MIN) reason = 'PAYMENT_PENDING'; }
      else { since = paid; if (now - paid > 3 * MIN) reason = 'RESTAURANT_SLOW'; }
      break;
    case 'ACCEPTED':
      since = at('ACCEPTED') ?? created;
      if (now - since > 25 * MIN) reason = 'RESTAURANT_SLOW';
      break;
    case 'READY':
      since = at('READY') ?? created;
      if (!o.rider_id) { if (now - since > MIN) reason = 'NO_RIDER_AVAILABLE'; }
      else { since = at('RIDER_ASSIGNED') ?? since; if (now - since > 10 * MIN) reason = 'RIDER_SLOW_TO_PICKUP'; }
      break;
    case 'PICKED_UP':
      since = at('PICKED_UP') ?? created;
      if (now - since > 40 * MIN) reason = 'TRANSIT_DELAY';
      break;
    case 'DELIVERED': reason = 'DELIVERED'; since = at('DELIVERED') ?? created; break;
    case 'CANCELLED': reason = 'CANCELLED'; since = at('CANCELLED') ?? created; break;
  }

  let pos: { lat: number; lng: number } | null = null;
  if (o.rider_id) {
    const [p] = await redis.geopos('riders:geo', o.rider_id);
    if (p) pos = { lng: Number(p[0]), lat: Number(p[1]) };
  }
  return {
    order_id: o.id as string, status: o.status as string, paid: !!paid, rider_assigned: !!o.rider_id,
    minutes_in_stage: Math.round((now - since) / 6000) / 10,
    expired_offers: ev.filter(e => e.type === 'OFFER_EXPIRED').length,
    delayed: !['ON_TRACK', 'DELIVERED', 'CANCELLED'].includes(reason),
    delay_reason: reason, explanation: EXPLAIN[reason],
    eta_seconds: etaSeconds(pos, o.status, { lat: o.rlat, lng: o.rlng }, { lat: o.drop_lat, lng: o.drop_lng }),
    rider_location: pos,
  };
}