# AI usage log

I used Claude (chat) as a pair programmer for design and first drafts. I ran, tested, debugged and changed the code myself, and I can explain every module.

| Area | What AI helped with | What I did |
|---|---|---|
| Stack and architecture | Suggested Postgres + Redis GEO + BullMQ + SSE | Chose Express over Fastify so I could explain every line |
| Schema and double-assignment design | Helped in writing the unique index, row lock and atomic capacity update | Drafted the Unique index, row lock .Ran the SQL, checked for duplicate active offers (0 rows), kept capacity 2 working |
| Orders, state machine, webhook | Helped in writing routes and HMAC verification | Written routes. Ran the smoke script, tested forged, stale and replayed events |
| Dispatch worker and sweeper | Helped in writing worker, expiry jobs, recovery | Ran race tests and the 200-order simulator |
| Tests and simulator | Helped in writing vitest suites and the simulator | Fixed one wrong expectation (illegal transition returns 409, not 403) |
| SSE tracking and ETA | Helped in writing gateway and ETA | Ran the tracking script and checked the ETA shrinks |
| Support, delay analysis, surge, rate limiting, docs | Helped in Groq support | Verified with tests and by hand in `/docs` |
| Deployment | Walked through Render, Neon, Redis Cloud | Set up accounts and environment variables; moved Postgres to port 5433 locally after a port clash |

Runtime AI: `POST /api/support/ask` calls a Groq model with tool calls over real order data, with a rule-based fallback. The model never sees data outside the caller's own orders.
