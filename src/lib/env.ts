import { z } from 'zod';
export const env = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_SECRET: z.string().min(32),
  WEBHOOK_SECRET: z.string().min(8),
  ENABLE_EVAL: z.string().default('false'),
  DISPATCH_RADIUS_KM: z.coerce.number().default(5),
  RATE_LIMIT_PER_MIN: z.coerce.number().default(1200),
  RATE_LIMIT_DISABLED: z.string().default('false'),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('llama-3.3-70b-versatile'),
  FRONTEND_ORIGIN: z.string().optional(),
}).parse(process.env);