import express from 'express';
import helmet from 'helmet';
import { env } from './lib/env.js';
import { AppError, errorHandler } from './lib/errors.js';
import { authRouter } from './modules/auth/routes.js';
import { evalRouter } from './modules/eval/routes.js';

const app = express();
app.use(helmet());
// payment webhook (express.raw) must be mounted here, before express.json
app.use(express.json({ limit: '100kb' }));
app.get('/health', (_req, res) => { res.json({ ok: true }); });
app.use('/api/auth', authRouter);
if (env.ENABLE_EVAL === 'true') app.use('/api/eval', evalRouter);
app.use(() => { throw new AppError(404, 'NOT_FOUND', 'Route not found'); });
app.use(errorHandler);
app.listen(env.PORT, () => console.log(`listening on ${env.PORT}`));