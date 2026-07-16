# rules.md — Pulse

Ground rules to keep the project's engineering story clean and defensible in an interview. The theme across all of these: **don't let a library do the part you're trying to prove you understand.**

## 1. Libraries — Use vs Avoid

### Use

- `ws` — raw WebSocket server. Minimal, unopinionated, forces you to own connection lifecycle.
- `ioredis` — Redis client for pub/sub + presence state.
- `pg` (or `postgres`/`drizzle` if you want typed queries) — event log + fallback queue storage.
- `prom-client` — metrics, same as your gateway project.
- `jsonwebtoken` — JWT _verification_ only.
- `zod` (or similar) — validate the publish API payload shape. Cheap correctness win, easy to explain.
- `k6` — load testing, including WS-capable scripts.
- `pino` — structured JSON logging (fast, low overhead — matters here since you're logging per-connection events, not just per-request).

### Avoid, and why

- **`socket.io`** — abstracts away rooms, adapters, and reconnection: exactly the mechanics you're building this project to demonstrate. Using it turns "I built a real-time fan-out system" into "I configured a library."
- **Any generic message broker beyond Redis pub/sub (Kafka/RabbitMQ) for this project** — you already proved broker literacy in your job-queue work. Adding one here dilutes the "different skill" story; Redis pub/sub is the right-sized tool for fan-out and keeps the focus on your own routing logic.
- **A frontend framework for the test client** — a single plain HTML/JS file with a `WebSocket` connection is enough to demo and test. Don't spend time on a React dashboard; it's not what's being evaluated here.
- **ORMs with heavy magic (e.g. full ActiveRecord-style)** — keep the Postgres layer simple and explicit (raw SQL or a thin query builder) so you can explain exactly what index/query is happening on backfill reads.
- **In-memory-only state with no Postgres backing** — tempting to skip the DB and keep everything in Redis/memory for speed, but then you can't demo bounded backfill correctly (Redis pub/sub messages aren't replayable by default), and you lose a legitimate "why did you choose Postgres for the log and Redis for pub/sub" interview answer.

## 2. Design Conventions

- **Every connection is registered exactly once**, keyed by a generated `connectionId` (not just `userId` — a user can have multiple connections). Never key registry state by `userId` alone or you can't support multi-tab/multi-device.
- **All cross-instance communication happens through Redis. Period.** No instance should ever call another instance directly (no service discovery, no instance-to-instance HTTP). If you find yourself wanting that, it's a sign the fan-out design has a gap — go back to the pub/sub channel design instead.
- **Event IDs are monotonic per-channel, not global.** Global monotonic IDs across all channels require coordination you don't need; per-channel sequences (e.g. Postgres `SERIAL` scoped by channel, or a Redis `INCR` per channel key) are sufficient and simpler.
- **Backpressure policy must be explicit, not accidental.** Decide up front: bounded buffer size per connection (e.g. 100 messages), and on overflow — drop oldest, drop newest, or disconnect the client? Write the decision down in code comments and in design.md-equivalent notes. "Unbounded buffer" is not an allowed answer; that's a memory leak waiting to be a chaos-test failure.
- **Heartbeats are mandatory, not optional.** A WebSocket can silently die (network drop) without a proper close event. Ping/pong on an interval with a timeout is what actually detects this — don't rely on the OS/TCP layer alone.
- **Presence uses TTL + heartbeat refresh, not just connect/disconnect events.** This handles the case where a disconnect event never fires cleanly (killed process, network partition).

## 3. Error Handling

- **Never let one bad connection crash the process.** Wrap all per-connection message handling in try/catch; a malformed client message should close _that_ connection (with a proper close code) or log-and-ignore, never throw unhandled.
- **Distinguish transient vs terminal errors on the publish path.** Redis publish failure is transient — retry with backoff, and if it keeps failing, fall back to direct local delivery only (documented degraded mode) plus an alert-worthy log line. A malformed event payload is terminal — reject at the API with a 400, don't let it into the pipeline.
- **Postgres write failures on the event log must not silently drop the event.** If you can't persist to the durable log, treat the publish as failed (return an error to the publisher) rather than pub/sub-ing an event that has no durable record — otherwise backfill correctness breaks (a connected client got it, a reconnecting client never will).
- **JWT verification failures close the connection immediately** with a clear WS close code (e.g. 4001 custom code for auth failure) — don't leave an unauthenticated socket half-open.
- **All errors get structured logs with a correlation ID** — for connection-level errors, that's the `connectionId`; for publish-path errors, that's the `eventId` once assigned (or a temp request ID before assignment).
- **Circuit-breaker-style protection on Redis dependency (optional but good):** if Redis is unreachable, don't let every publish call hang/retry indefinitely — fail fast after a short timeout and degrade to the documented local-only mode.

## 4. Testing Rules

- Unit test the registry, backpressure buffer, and backfill logic **in isolation**, without needing real WebSocket connections or Redis — these are pure-enough logic that they shouldn't need infra to test.
- Integration tests must run **at least 2 server instances** against a real (or test-container) Redis — a single-instance integration test proves nothing about the core claim of this project (cross-instance fan-out).
- At least one test should simulate a slow-reading client (artificially delay reads) and assert other connections are unaffected — this is your backpressure proof, don't skip it.
- At least one chaos test: kill an instance mid-test, verify its connections' users get marked offline within the expected TTL window, and reconnect+backfill recovers cleanly.

## 5. What "done" looks like for each must-have feature

Don't mark a feature complete until you can answer, out loud, in one sentence: _"Here's the test that proves this works."_ If you can't, the feature isn't done — it's implemented but unverified, which is exactly the gap an interviewer's follow-up question will find.
