import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import { env } from './lib/env.js';
import { AppError, errorHandler } from './lib/errors.js';
import { limit } from './middleware/rateLimit.js';
import { openapi } from './docs/openapi.js';
import { authRouter } from './modules/auth/routes.js';
import { seedAdmin } from './modules/auth/seed.js';
import { evalRouter } from './modules/eval/routes.js';
import { trackRouter } from './modules/orders/track.js';
import { ordersRouter } from './modules/orders/routes.js';
import { ridersRouter } from './modules/riders/routes.js';
import { paymentsRouter } from './modules/payments/routes.js';
import { supportRouter } from './modules/support/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import { startWorker } from './workers/dispatch.js';

const app = express();
app.set('trust proxy', 1);
app.get('/openapi.json', (_req, res) => { res.json(openapi); });
app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi as any)); // before helmet, Swagger UI needs inline scripts
app.use(helmet());
app.use(express.static('public'));
app.use(cors({ origin: env.FRONTEND_ORIGIN ? env.FRONTEND_ORIGIN.split(',') : true }));
app.use('/api/payments', paymentsRouter); // raw body, must stay before express.json
app.use(express.json({ limit: '100kb' }));
app.get('/health', (_req, res) => { res.json({ ok: true }); });
if (env.ENABLE_EVAL === 'true') app.use('/api/eval', evalRouter);
app.use('/api/auth', limit('auth', 30, 60, 'ip'), authRouter);
app.use('/api/support', limit('support', 20), supportRouter);
app.use('/api', limit('global', env.RATE_LIMIT_PER_MIN));
app.use('/api/orders', trackRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/riders', ridersRouter);
app.use('/api/admin', adminRouter);
app.use(() => { throw new AppError(404, 'NOT_FOUND', 'Route not found'); });
app.use(errorHandler);

seedAdmin().catch(e => console.error('seed admin failed', e.message));
startWorker();
app.listen(env.PORT, () => console.log(`listening on ${env.PORT}`));