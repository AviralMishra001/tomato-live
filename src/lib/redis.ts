import { Redis } from 'ioredis';
import { env } from './env.js';
export const mkRedis = () => new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
export const redis = mkRedis();