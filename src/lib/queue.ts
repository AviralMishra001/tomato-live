import { Queue } from 'bullmq';
import { mkRedis } from './redis.js';
export const dispatchQueue = new Queue('dispatch', { connection: mkRedis() });
const opts = { removeOnComplete: true, removeOnFail: true };
export const queueDispatch = (orderId: string) =>
  dispatchQueue.add('dispatch', { orderId }, { ...opts, jobId: `dispatch-${orderId}` });
export const queueExpire = (offerId: string) =>
  dispatchQueue.add('expire', { offerId }, { ...opts, delay: 30_000, jobId: `expire-${offerId}` });