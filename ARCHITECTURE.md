# Architecture

One deployable (Express 5 + TypeScript) with clear modules. The HTTP API never dispatches; a queue-driven worker in the same process does.

```text
Clients / tests
      |
Express API: auth, orders, riders, payments, support, admin, eval, docs
      |                                   |
Postgres (source of truth)          Redis: GEO locations, BullMQ queue, pub/sub
      |                                   |
      +------ Dispatch worker + sweeper --+
                         |
        Redis pub/sub -> SSE gateway -> customer
```

Modules: `src/modules/{auth,orders,riders,payments,support,admin,eval}`, `src/workers/dispatch.ts`, `src/lib/*` (queue, redis, eta, surge), `src/middleware/*` (auth, rate limit).

## Data model (Postgres)

| Table | Purpose |
|---|---|
| `users` | role (customer, restaurant, rider, admin), email, password hash, lat/lng |
| `riders` | `capacity`, `active_load`, with `CHECK (active_load BETWEEN 0 AND capacity)` |
| `orders` | status, total, customer, restaurant, rider, drop point, `paid_at`, `UNIQUE (customer_id, idem_key)` |
| `offers` | one offer to one rider for one order, status, `expires_at`, `UNIQUE (order_id, rider_id)` |
| `payment_events` | processed webhook event ids |
| `order_events` | audit trail (status changes, offers, expiries), used by support and admin timeline |

Redis keys: `riders:geo` (GEO set of latest positions), `riders:seen` (last ping time), `rider:orders:<id>` (orders a rider carries, for location fan-out), channel `order:<id>` (events), BullMQ queue `dispatch`.

## Key decisions

**No double assignment.** Four layers: a partial unique index `one_active_offer` on `offers(order_id)` for pending or accepted offers; `SELECT ... FOR UPDATE` on the order row in both the dispatch and accept transactions; an atomic `UPDATE riders SET active_load = active_load + 1 WHERE active_load < capacity` (0 rows means the rider is full); and the `CHECK` constraint as a last guard. Correctness lives in the database, so worker concurrency (10 jobs) and restarts are safe.

**Rider accepts after the timeout.** Accept runs `UPDATE offers SET status='ACCEPTED' WHERE status='PENDING' AND expires_at > now()`. Zero rows returns `409`. An expiry job (30 s delay) and a sweeper mark the offer `EXPIRED`, release the rider's load exactly once, and re-queue the order. A retried accept by the same rider returns 200.

**Idempotent order creation.** `UNIQUE (customer_id, idem_key)` with `INSERT ... ON CONFLICT DO NOTHING`. A replay returns the original order; the same key with a different body returns `409`.

**Location writes scale.** A ping is a Redis `GEOADD` plus a `ZADD` on `riders:seen`, with no database write. 100 riders at one ping per 5 s is about 20 pings per second. Nearest-rider search is `GEOSEARCH` by radius. Riders silent for 60 s are filtered at query time and removed by the sweeper.

**Recovery.** The sweeper (every 5 s) expires stale offers and re-queues `READY` orders that have no live offer, so a lost job cannot strand an order. It skips work when the API has been idle for 5 minutes so a scale-to-zero database can sleep.

**Payments.** Raw-body HMAC-SHA256, timing-safe compare, 5-minute timestamp window, event id stored for replay protection, amount checked against the order total. `ACCEPTED` is refused until `paid_at` is set.

**Realtime.** Status changes and rider pings are published on `order:<id>`; the SSE gateway subscribes once and fans out to open connections. ETA is straight-line distance at 20 km/h plus a pickup allowance, recomputed on every event.

**AI support.** A bounded tool loop (3 tools, max 4 rounds). Tools check order ownership and return facts computed from `orders`, `order_events` and Redis. The prompt forbids guessing; a rule-based fallback answers from the same facts if the LLM fails. Delay reasons are rule-based and deterministic, so ops can audit them.

**Surge and rate limiting (bonus).** Surge multiplier = waiting `READY` orders / online riders: 1x, 1.5x at ratio 1, 2x at ratio 2, applied to the search radius; the sweeper re-queues oldest orders first. Rate limiting is an in-memory fixed window per user (per IP for auth).

## Security

JWT (HS256 pinned, expiry set) with role and ownership checks; argon2 password hashes; Zod validation on every input; parameterized SQL; `helmet`; 100 KB body limit; eval hooks off unless `ENABLE_EVAL=true`; webhook signature checked before any parsing; support tools scoped to the caller.

## Trade-offs

- One deployable is simpler, but the worker shares CPU with the API.
- Fixed-window, in-memory rate limiting allows a burst at window edges and assumes one instance. A Redis-backed limiter would be needed to scale out.
- Straight-line ETA and radius ignore roads; a routing service would improve both.
- Batching two orders per route is not built. Capacity 2 already lets a rider hold two orders, but they are not route-optimised.
- Free hosting (Render, Neon, Redis Cloud) sleeps and has throughput caps, so the live link is a demo of correctness rather than of peak load.

## Measured results (local run)

- Integration tests: 11 of 11 pass (dispatch races, idempotency, state machine, webhook forgery and replay, support, docs).
- Simulator: 100 riders, 200 orders over 2 minutes. 200 delivered, 0 double assignments.