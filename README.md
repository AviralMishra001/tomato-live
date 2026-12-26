# Tomato Live: order dispatch and live tracking backend

Live: https://tomato-live-rfi9.onrender.com | API docs: `/docs` | Health: `/health`

Express 5 + TypeScript. Postgres is the source of truth. Redis holds rider locations (GEO), the job queue (BullMQ) and pub/sub. Tracking uses SSE. Support answers use Groq with tool calls. Design is in [ARCHITECTURE.md](ARCHITECTURE.md), AI usage in [AI_LOG.md](AI_LOG.md).

## Run locally

```bash
docker compose up -d                       # Postgres on 5433, Redis on 6379
cp .env.example .env                       # then fill it in (table below)
npm install
node --env-file=.env scripts/migrate.mjs   # applies src/db/schema.sql to an empty DB
npm run dev                                # http://localhost:3000, docs at /docs
```

Local `DATABASE_URL`: `postgres://postgres:dev@localhost:5433/tomato`

## Environment

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `REDIS_URL` | no | default `redis://localhost:6379` |
| `JWT_SECRET` | yes | 32+ characters |
| `WEBHOOK_SECRET` | yes | `whsec_aiopen_r2_test` for the evaluation |
| `ENABLE_EVAL` | no | `true` enables `/api/eval/*` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | no | creates an admin user on boot |
| `GROQ_API_KEY`, `GROQ_MODEL` | no | enables LLM support answers; without a key, rule-based answers from the same data are used |
| `DISPATCH_RADIUS_KM` | no | default 5 |
| `RATE_LIMIT_PER_MIN` | no | per-user limit, default 1200 |
| `FRONTEND_ORIGIN` | no | comma-separated CORS origins |

## Test logins

- `POST /api/eval/actors` returns riders, restaurants and customers with tokens (needs `ENABLE_EVAL=true`).
- `POST /api/auth/register` (customer, restaurant, rider), then `POST /api/auth/login`.
- Admin: the `ADMIN_EMAIL` / `ADMIN_PASSWORD` set on the deployment.

## API

| Endpoint | Role | Purpose |
|---|---|---|
| `POST /api/orders` | customer | create order, `Idempotency-Key` header required |
| `GET /api/orders/:id` | participant, admin | order with `id`, `status`, `total` |
| `POST /api/orders/:id/status` | by transition | `{ "status": "ACCEPTED" }` |
| `GET /api/orders/:id/track` | participant, admin | SSE stream |
| `POST /api/riders/:id/location` | rider | `{ "lat", "lng" }` |
| `GET /api/riders/:id/offers` | rider | `{ "offers": [{ "offer_id", "order_id" }] }` |
| `POST /api/riders/:id/offers/:offerId/accept` | rider | 200, or 409 if expired |
| `POST /api/payments/webhook` | signed | see below |
| `POST /api/support/ask` | customer, admin | `{ "question", "order_id?" }` |
| `GET /api/admin/orders/:id/timeline` | admin | analysis, events, offers |
| `GET /api/admin/delays` | admin | delay reasons for active orders |
| `GET /api/admin/surge` | admin | current surge level |

Errors always look like `{ "error": { "code", "message" } }`.

## Realtime tracking (SSE)

`GET /api/orders/:id/track` with `Authorization: Bearer <jwt>`, or `?token=<jwt>` for browser `EventSource`.
Events: `snapshot` (on connect), `status`, `assigned`, `location`. Each event carries the full state:

```json
{ "order_id": "...", "status": "READY", "rider_id": "...",
  "rider_location": { "lat": 26.45, "lng": 80.33 }, "eta_seconds": 355 }
```

The stream closes after `DELIVERED` or `CANCELLED`. A reconnect gets a fresh `snapshot`.

## Payment webhook

`POST /api/payments/webhook`, body `{ "id", "type": "payment.succeeded", "data": { "order_id", "amount" } }`, header `X-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`.
Wrong signatures, timestamps older than 5 minutes and amounts that differ from the order total are rejected. A replayed event id returns `{ "duplicate": true }` and changes nothing. An order can only be accepted after payment.

## Dispatch rules

When an order becomes `READY` a job is queued. The worker offers it to the nearest online rider inside the radius with spare capacity. The offer lasts 30 seconds, then the next rider is tried. Under surge (more waiting orders than online riders) the radius grows 1.5x or 2x.

## AI support

`POST /api/support/ask` runs a tool loop with three tools: `list_my_orders`, `get_order_status`, `get_delay_analysis`. Tools only read the caller's own orders. The model is told to answer only from tool results. If the LLM is unavailable, the answer is built from the same data by rules. Delay reasons: `PAYMENT_PENDING`, `RESTAURANT_SLOW`, `NO_RIDER_AVAILABLE`, `RIDER_SLOW_TO_PICKUP`, `TRANSIT_DELAY`, `ON_TRACK`. Ops can list them with `GET /api/admin/delays`.

## Feature status

| Item | Status |
|---|---|
| M1 auth, roles, validation, one error format | done |
| M2 state machine, idempotent create | done |
| M3 Redis GEO locations, 60 s offline | done |
| M4 dispatch, 30 s offers, race safety | done |
| M5 SSE tracking with ETA | done |
| M6 signed, idempotent webhook | done |
| M7 AI support with tool calls, delay classification | done |
| G1 race tests, G2 simulator | done |
| Bonus: rate limiting | done |
| Bonus: surge-aware assignment | done |
| Bonus: batching two orders per route | not built |

Rate limits: 1200 requests/min per user (configurable), 30/min per IP on auth, 20/min per user on support. The webhook and `/api/eval/*` are exempt. Over the limit returns `429` with `Retry-After`.

## Tests

```bash
npm test                                   # needs the server running
API=https://tomato-live-rfi9.onrender.com/api npm test
npm run simulate                           # 100 riders, 200 orders over 2 minutes
```

## Deployment

Render (free web service) + Neon (Postgres) + Redis Cloud (Redis). Build: `npm install --include=dev && npm run build`. Start: `npm start` (runs `scripts/migrate.mjs` first). A free web service sleeps after 15 idle minutes, so an uptime monitor pings `/health` every 5 minutes.

## Known limits

- ETA is straight-line distance at 20 km/h plus a fixed pickup allowance.
- Delay thresholds are fixed constants.
- SSE does not replay events missed while disconnected; the snapshot restores state.
- Rate limiting is in memory, per instance, so it assumes a single instance.
- Free-tier Redis has a low operations cap, so heavy load is best verified locally with `npm run simulate`.