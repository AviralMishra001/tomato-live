import { z } from 'zod';
export const env = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string(),
  WEBHOOK_SECRET: z.string().min(8),
  JWT_SECRET: z.string().min(32),
  ENABLE_EVAL: z.string().default('false'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  DISPATCH_RADIUS_KM: z.coerce.number().default(5),
}).parse(process.env);