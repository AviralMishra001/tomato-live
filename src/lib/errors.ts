import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let status = 500, code = 'INTERNAL', message = 'Something went wrong';
  if (err instanceof AppError) ({ status, code, message } = err);
  else if (err instanceof ZodError) {
    status = 400; code = 'VALIDATION';
    message = err.issues.map(i => `${i.path.join('.')}: ${i.message}`).join(', ');
  } else if (err.code === '23505') {
    status = 409; code = 'CONFLICT'; message = 'Already exists';
  } else if (err.status >= 400 && err.status < 500) {
    status = err.status; code = 'BAD_REQUEST'; message = 'Invalid request';
  } else console.error(err);
  res.status(status).json({ error: { code, message } });
};