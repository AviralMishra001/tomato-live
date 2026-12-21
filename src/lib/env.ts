import { z } from 'zod';
export const env = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string(),
  JWT_SECRET: z.string().min(32),
  ENABLE_EVAL: z.string().default('false'),
}).parse(process.env);