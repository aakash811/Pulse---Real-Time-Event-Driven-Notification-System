# Pulse — Implementation Plan

## Project State
- Empty repo at `D:\Aakash\Project\RTED-Notification-Service`
- Only `docs/` exists with PRD, architecture, rules, phases
- No `src/`, no `package.json`, no Docker config yet

## Module-by-Module Implementation Order

Each module below corresponds to a phase from `docs/phases.md`, but broken into executable tasks with exact file targets.

---

### Phase 0 — Setup & Bootstrap

**Goal:** Run 2 instances that accept WebSocket connections and log "connected".

**Files to create:**

1. `package.json`
   - Scripts: `dev` (tsx watch on src/index.ts), `test`, `lint`, `typecheck`
   - Dependencies: `ws`, `ioredis`, `pg`, `prom-client`, `jsonwebtoken`, `zod`, `pino`, `uuid`
   - Dev deps: `typescript`, `tsx`, `@types/ws`, `@types/node`, `@types/pg`, `@types/jsonwebtoken`, `@types/uuid`, `@types/pino`, `pino-pretty`

2. `tsconfig.json`
   - Strict mode, ESNext modules, outDir `dist/`, rootDir `src/`

3. `src/config/index.ts`
   - Env-driven config: `REDIS_URL`, `POSTGRES_URL`, `PORT`, `HEARTBEAT_INTERVAL_MS`, `HEARTBEAT_TIMEOUT_MS`, `BACKFILL_MAX_EVENTS`, `BACKFILL_MAX_AGE_MS`, `BUFFER_LIMIT`, `JWT_SECRET`, `INSTANCE_ID` (uuid v4 on boot)

4. `src/ws/server.ts`
   - Create `WebSocket.Server` from `ws`, per-instance `PORT`
   - Upgrade handler: extract JWT from query param or first message, verify via `src/auth/jwt.middleware.ts`
   - On auth failure: close with code 4001
   - On success: create `Connection` from `src/ws/connection.ts`, register in `src/ws/registry.ts`, start heartbeat

5. `src/ws/connection.ts`
   - Class with: `connectionId` (uuid), `userId`, `socket` (ws instance), `outboundBuffer` (array, max `BUFFER_LIMIT`), `channelSubscriptions` (Set of channel names)
   - Methods: `send(event)`, `close(code, reason)`, `addChannel(channel)`, `removeChannel(channel)`

6. `src/ws/registry.ts`
   - `Map<string, Set<Connection>>` keyed by `userId`
   - Methods: `register(userId, connection)`, `unregister(userId, connectionId)`, `getConnections(userId)`, `getAll()`, `size()`

7. `src/auth/jwt.middleware.ts`
   - Verify JWT, return `{ userId, ... }` or throw
   - No issuance — just verification against `JWT_SECRET`

8. `src/index.ts`
   - Bootstrap: load config, create WS server, log "Instance {INSTANCE_ID} listening on {PORT}"

9. `docker-compose.yml`
   - Services: `app` (build from Dockerfile, 2 replicas on ports 3001/3002), `redis`, `postgres`, `prometheus`, `grafana`
   - Env: `REDIS_URL=redis://redis:6379`, `POSTGRES_URL=postgres://postgres:postgres@postgres:5432/pulse`

10. `Dockerfile`
    - Node 20 slim, copy package.json, install, copy src, `tsx` dev or build for prod

**Validation:** `docker compose up` shows 2 instances, browser connects to ws://localhost:3001 and ws://localhost:3002, both log "connected".

---

### Phase 1 — Connection Lifecycle

**Goal:** Multi-tab tracking, heartbeat, clean disconnect, ghost cleanup.

**Files to create / extend:**

1. `src/ws/heartbeat.ts`
   - `setInterval` every `HEARTBEAT_INTERVAL_MS` per connection: send ping
   - On pong: reset `lastPongAt`
   - Background checker every `HEARTBEAT_INTERVAL_MS`: close connections where `Date.now() - lastPongAt > HEARTBEAT_TIMEOUT_MS`
   - On socket close/error: remove from registry, decrement presence

2. `src/ws/backpressure.ts`
   - `send()` on connection: if `outboundBuffer.length >= BUFFER_LIMIT`, drop oldest (policy from rules.md — drop oldest), increment `droppedEvent` metric
   - If buffer still full after drop, close connection with code 1013 (policy: disconnect on sustained overflow)
   - Record buffer depth histogram for metrics

**Validation:** Open 3 tabs as same user, registry shows 3 connections for that userId. Kill network on one tab, verify heartbeat timeout closes it within expected window.

---

### Phase 2 — Fan-Out Across Instances

**Goal:** Cross-instance event delivery via Redis pub/sub.

**Files to create:**

1. `src/fanout/channels.ts`
   - `getUserChannel(userId)` → `user:{userId}`
   - `getTopicChannel(topic)` → `topic:{topic}`
   - `parseChannel(channel)` → `{ type, id }`

2. `src/fanout/subscriber.ts`
   - On server start: subscribe to wildcard `*` or specific channels per connection's subscriptions
   - On Redis message: parse event, check local registry for target user, deliver to matching connections
   - Ignore events for users not in local registry (cheap no-op per rules.md)

3. `src/fanout/publisher.ts`
   - `publish(channel, event)` → redis.publish

4. `src/api/publish.route.ts`
   - HTTP server on same port (separate server or mounted on same instance) for `POST /events`
   - Validate body with Zod: `{ channel, payload, targetUserId? }`
   - Assign eventId per channel: `events:{channel}:seq` INCR in Redis (fast, per-channel monotonic)
   - Persist to Postgres via `src/events/event.store.ts`
   - Publish to Redis pub/sub channel
   - Return `{ eventId, channel, createdAt }`

**Validation:** Client X connects to Instance A. Publish event targeting Client X via Instance B's `POST /events`. Client X receives it.

---

### Phase 3 — Durable Event Log & Backfill

**Goal:** Postgres-backed ordered event log with bounded backfill.

**Files to create:**

1. `src/events/event.model.ts`
   - Type: `{ eventId: string, channel: string, payload: unknown, createdAt: Date }`

2. `src/events/event.store.ts`
   - `insert(event)` → INSERT into `events` table
   - `getSince(channel, lastEventId, limit)` → SELECT WHERE channel = $1 AND event_id > $2 ORDER BY event_id ASC LIMIT $3
   - Handle gap: if `lastEventId` not found, backfill from beginning of channel's retention window

3. `src/events/backfill.ts`
   - On connect: if client sends `lastEventId`, query Postgres, send events one-by-one with small delay to respect backpressure
   - After backfill completes, subscribe connection to live Redis channel
   - Race condition handling: buffer live events arriving during backfill, deduplicate by eventId after backfill ends

4. `migrations/001_events.sql`
   - Table `events`: `id SERIAL PRIMARY KEY`, `channel TEXT NOT NULL`, `event_id TEXT NOT NULL`, `payload JSONB NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - Index: `(channel, event_id)` for backfill queries
   - Optional: TTL via `pg_cron` or app-level retention job

**Validation:** Disconnect client, publish 5 events, reconnect with `lastEventId` from before disconnect. Confirm exactly 5 events arrive once each, in order.

---

### Phase 4 — Presence

**Goal:** Redis-backed online/offline tracking with debounce.

**Files to create:**

1. `src/presence/presence.service.ts`
   - Key: `presence:{userId}` — string value is connection count, TTL `HEARTBEAT_INTERVAL_MS * 3`
   - On connect: `INCR presence:{userId}`, `EXPIRE presence:{userId} TTL`
   - On disconnect: `DECR presence:{userId}` — if result is 0 or key missing, user is offline
   - Debounce: don't emit "offline" immediately; wait `PRESENCE_DEBOUNCE_MS` (e.g. 5s) to allow quick reconnect
   - `isOnline(userId)` → Redis EXISTS check
   - `getConnectionCount(userId)` → Redis GET + parseInt

2. `src/presence/presence.api.ts`
   - `GET /presence/:userId` → returns `{ userId, online: boolean, connectionCount: number }`

3. `src/presence/presence.events.ts` (optional per PRD)
   - Publish presence change events to `presence:changes` channel for subscribers

**Validation:** Kill client, presence flips to offline within debounce window. Reconnect, flips back to online.

---

### Phase 5 — Backpressure & Fallback

**Goal:** Bounded buffers, drop policy, and fallback queue for offline users.

**Files to create / extend:**

1. `src/ws/backpressure.ts` (already created in Phase 1, extend with metrics)
   - Ensure drop-oldest policy is explicit in code comments
   - Export `OutboundBuffer` class for isolated unit testing

2. `src/fallback/fallback.queue.ts`
   - Interface `FallbackChannel` with method `enqueue(userId, event)`
   - Implementation `PendingNotificationStore` using Postgres table `pending_notifications`
   - `enqueue`: INSERT into `pending_notifications` with `user_id`, `event_id`, `payload`, `created_at`, `status = 'pending'`
   - Called from publish flow when `presence.service.isOnline(targetUserId) === false` AND no Redis pub/sub delivery target exists

3. `src/fallback/channels/email.stub.ts`
   - Stub: logs `[email-stub] Would send email to user {userId} for event {eventId}`
   - This satisfies "interface + one real implementation" per PRD

4. `migrations/002_pending_notifications.sql`
   - Table `pending_notifications`: `id SERIAL PRIMARY KEY`, `user_id TEXT NOT NULL`, `event_id TEXT NOT NULL`, `payload JSONB NOT NULL`, `status TEXT NOT NULL DEFAULT 'pending'`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - Index on `(user_id, status)`

**Validation:** Slow client connected with `socket.delay = 5000ms` on reads. Publish burst, normal clients unaffected, slow client's buffer fills/drops per policy. Publish to offline user, confirm row in `pending_notifications`.

---

### Phase 6 — Observability & Load Testing

**Goal:** Metrics, dashboards, load tests.

**Files to create:**

1. `src/metrics/prometheus.ts`
   - Register metrics:
     - `ws_connections_active` (gauge, per instance)
     - `ws_connections_total` (counter)
     - `events_published_total` (counter, by channel)
     - `events_delivered_total` (counter, by channel)
     - `events_dropped_total` (counter, reason: backpressure)
     - `event_delivery_latency_seconds` (histogram)
     - `presence_online_users` (gauge)
     - `fallback_queue_depth` (gauge)
   - Expose `/metrics` endpoint on HTTP server

2. `load-test/k6/connections.js`
   - Ramp concurrent WS connections per instance
   - Record ceiling where connections start failing or latency spikes

3. `load-test/k6/publish-throughput.js`
   - Sustained publish rate, measure P50/P95/P99 delivery latency

4. `load-test/k6/chaos.js`
   - Kill an instance mid-test, measure time-to-offline and reconnect recovery

5. `grafana/dashboards/pulse.json` (or similar)
   - Import dashboard with above metrics

**Validation:** Grafana shows live metrics during load test. Capture real numbers.

---

### Phase 7 — Tests, Docs, Polish

**Goal:** Verified, documented, interview-ready.

**Files to create:**

1. `test/unit/registry.test.ts`
   - register/unregister, multi-user, multi-connection-per-user

2. `test/unit/backpressure.test.ts`
   - Buffer fills, oldest dropped, disconnect on sustained overflow

3. `test/unit/backfill.test.ts`
   - Query since event ID, gap handling, limit enforcement

4. `test/integration/fanout.test.ts`
   - Spin up 2 WS instances + Redis in testcontainers or docker-compose
   - Connect client to Instance A, publish from Instance B, assert delivery
   - Must run 2 instances per rules.md

5. `test/integration/slow-client.test.ts`
   - Deliberately delay reads on one connection, assert other connections unaffected

6. `test/integration/chaos.test.ts`
   - Kill instance mid-test, verify presence goes offline, reconnect + backfill recovers

7. `README.md`
   - Architecture diagram (copy from docs/architecture.md)
   - Setup instructions
   - Load test results (fill in with real numbers)
   - Explicit note on why `socket.io` was avoided
   - Resume bullet targets filled with measured numbers

8. Demo assets:
   - Record Phase 2 cross-instance delivery
   - Record Phase 5 backpressure slow-client test

---

## Key Design Decisions (from rules.md, enforced)

1. **Raw `ws`, not `socket.io`** — own the registry/fan-out mechanics
2. **Redis pub/sub for cross-instance only** — no instance-to-instance HTTP
3. **Event IDs monotonic per channel** — Redis `INCR` on `events:{channel}:seq`
4. **Backpressure: drop oldest, then disconnect** — never unbounded buffer
5. **Heartbeat mandatory** — ping/pong with timeout, don't rely on TCP
6. **Presence: TTL + heartbeat refresh** — handles killed process / network partition
7. **Postgres write must succeed before pub/subbing** — otherwise backfill correctness breaks
8. **All errors structured logs with correlation ID** — connectionId or eventId
9. **Circuit breaker on Redis** (optional but good) — fail fast after short timeout, degrade to local-only

---

## Dependencies Between Modules

```
Phase 0 (setup) → Phase 1 (connection lifecycle)
    ↓
Phase 2 (fan-out) ← requires Phase 1 (registry)
    ↓
Phase 3 (event log) ← requires Phase 2 (publish API)
    ↓
Phase 4 (presence) ← requires Phase 1 (connect/disconnect hooks)
    ↓
Phase 5 (backpressure/fallback) ← requires Phase 2 (publish flow) + Phase 4 (presence check)
    ↓
Phase 6 (observability) ← requires all above for metrics sources
    ↓
Phase 7 (tests/docs) ← requires all above
```

**Note:** Presence (Phase 4) could be built in parallel with Event Log (Phase 3) since they hook into different points. Backpressure (Phase 5) depends on Publish flow (Phase 2) and Presence (Phase 4).

---

## Validation Gate Per Phase

Do not mark a phase complete until you can answer, out loud, in one sentence: *"Here's the test that proves this works."* If you can't, the phase is implemented but unverified.

---

## Open Questions / Out of Scope

- Multi-region fan-out — explicitly out of scope per PRD
- Native mobile push — stub only
- Admin UI — skip
- Circuit breaker implementation details — optional, document if skipped
- Rate limiting on publish API — nice-to-have, reuse gateway pattern if available
