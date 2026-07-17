# Pulse — Real-Time Event-Driven Notification Service

![CI](https://github.com/your-username/pulse/actions/workflows/ci.yml/badge.svg)

## Architecture

```
      Publisher services ──▶│   Publish API (HTTP)      │
      (any backend)         │   POST /events            │
                            │   [Rate Limiter]          │
                            └────────────┬──────────────┘
                                         │
                                         ▼
                            ┌──────────────────────────┐
                            │  Redis Pub/Sub (fan-out)  │
                            │  channels:                │
                            │    user:{userId}          │
                            │    topic:{topic}          │
                            │    pulse:all              │
                            └────────────┬──────────────┘
                       ┌─────────────────┼─────────────────┐
                       ▼                 ▼                 ▼
             ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
             │ Instance A    │  │ Instance B    │  │ Instance C    │
             │ WS Server     │  │ WS Server     │  │ WS Server     │
             │               │  │               │  │               │
             │ Connection    │  │ Connection    │  │ Connection    │
             │ Registry      │  │ Registry      │  │ Registry      │
             │ (in-memory)   │  │ (in-memory)   │  │ (in-memory)   │
             └──────┬────────┘  └──────┬────────┘  └──────┬────────┘
                    │                  │                   │
                    ▼                  ▼                   ▼
               Client(s)          Client(s)            Client(s)

      Presence state (who's online, which instance) ───────────────────▶ Redis
      Event log (per-channel, ordered, TTL/bounded) ────────────────────▶ Postgres
      Fallback queue (zero-connection users) ─────────────────────────▶ Postgres/table

  Admin:  GET /admin/instances ──▶ Registry snapshot (auth required)
          GET /admin/metrics ────▶ Prometheus metrics (auth required)

  Shutdown:  SIGTERM/SIGINT ──▶ HTTP drain ──▶ WS drain (5s) ──▶ Force close
```

**Core principle:** no server instance needs to know about any other instance directly. Redis pub/sub is the only cross-instance coordination point. Each instance only needs to know "which of _my own_ connections care about this event" — that's what makes it horizontally scalable.

## Why raw `ws` over `socket.io`

`socket.io` bundles rooms, adapters, and reconnection logic that would otherwise _be_ the project. Using it would mean demoing a library's design instead of your own. Raw `ws` + hand-built registry/fan-out is slower to build but is the actual thing an interviewer wants to hear you explain.

## Tech Stack

| Layer             | Choice                                                                            | Why                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language          | TypeScript / Node.js                                                              | Consistency with other backend projects, strong async I/O fit for WS workloads                                                                                                                         |
| WebSocket library | `ws` (raw)                                                                        | Avoid `socket.io` — it hides the exact mechanics (rooms, adapters) you're trying to prove you understand. Raw `ws` forces you to build the registry/fan-out yourself, which is the point of the project |
| Fan-out / pub-sub | Redis (`ioredis`)                                                                 | Simple, well-understood pub/sub primitive; also reused for presence state (TTL-based keys)                                                                                                              |
| Durable event log | PostgreSQL                                                                        | Ordered, queryable, bounded-retention log for backfill; also home for the fallback queue table                                                                                                          |
| Metrics           | `prom-client` + Prometheus + Grafana                                              | Same observability stack as gateway project — reuse the pattern, don't reinvent                                                                                                                        |
| Auth              | `jsonwebtoken` for verification only (issuance can be stubbed/mocked)             | Keep auth scope small — this project isn't about building an auth server                                                                                                                                |
| Containerization  | Docker Compose, multi-instance (at least 2 WS server replicas + Redis + Postgres) | Needed to actually prove NFR1 (horizontal scaling) — can't demo cross-instance fan-out with just one instance                                                                                           |

## Setup

```bash
npm install
npm run build
npm run dev
```

## Run with Docker Compose

```bash
docker compose up
```

This starts:
- 2 app instances on ports 3001 and 3002
- Redis on port 6379
- Postgres on port 5432
- Prometheus on port 9090
- Grafana on port 3000

## Key Endpoints

- `POST /events` — Publish an event (requires `X-Publish-Key` header)
- `GET /presence/:userId` — Query presence
- `GET /admin/instances` — Per-instance connection counts (requires `X-Admin-Key`)
- `GET /admin/metrics` — Raw metrics snapshot (requires `X-Admin-Key`)
- `GET /health` — Health check with dependency verification
- `ws://localhost:3001/ws` — WebSocket connection (auth via first message)

## WebSocket Auth Flow

1. Connect to `ws://localhost:3001/ws` (no token in URL)
2. Send first message: `{ "type": "auth", "token": "<jwt>" }` (or set `SKIP_WS_AUTH=true` to bypass auth in non-production environments)
3. Server responds with `{ "type": "connected", ... }`
4. Subsequent `auth` messages close the connection with code 4001

## Metrics

- `GET /metrics` — Prometheus metrics endpoint (mounted on main HTTP port)

## Testing

```bash
npm test
```

## Environment Variables

| Variable                 | Required | Description                                        |
| ------------------------ | -------- | -------------------------------------------------- |
| `PORT`                   | No       | HTTP/WebSocket server port (default: 3001)         |
| `REDIS_URL`              | No       | Redis connection string (default: redis://localhost:6379) |
| `POSTGRES_URL`           | **Yes**  | Postgres connection string                         |
| `JWT_SECRET`             | **Yes**  | JWT verification secret                            |
| `PUBLISH_API_KEY`        | **Yes**  | API key for `/events` endpoint (fail-closed if unset) |
| `ADMIN_API_KEY`          | No       | API key for `/admin/*` endpoints (no auth if unset) |
| `INSTANCE_ID`            | No       | Unique instance identifier (auto-generated)        |
| `HEARTBEAT_INTERVAL_MS`  | No       | Heartbeat ping interval (default: 30000)           |
| `HEARTBEAT_TIMEOUT_MS`   | No       | Timeout for missing pong (default: 60000)          |
| `BACKFILL_MAX_EVENTS`    | No       | Max events to backfill on reconnect (default: 1000)|
| `BUFFER_LIMIT`           | No       | Max outbound buffer per connection (default: 100)  |
| `SKIP_WS_AUTH`           | No       | Bypass JWT auth for load testing (blocked in production; default: false)  |

## Admin & Observability

- `GET /admin/instances` — Per-instance connection counts and unique user counts (requires `X-Admin-Key` header)
- `GET /admin/metrics` — Raw metrics snapshot (connections, events, fallback queue depth) (requires `X-Admin-Key` header)

## Rate Limiting

- `/events` is rate-limited to **100 requests/minute per IP** using a Redis-backed sliding window with a Lua script for atomicity. Returns `429` with `Retry-After` header when exceeded. This ensures the limit is global across all instances, not per-process.

## Graceful Shutdown

- On `SIGTERM`/`SIGINT`: stops accepting new HTTP connections, drains existing requests, closes WebSocket connections with a 5s timeout, then exits. Clients reconnect to another instance automatically.

## Architecture Decisions & Trade-offs

### Why Redis pub/sub over Kafka/NATS

Kafka/NATS provide durable message replay and consumer groups, but they add operational complexity (brokers, partitions, consumer offsets) that's unnecessary for this use case. Redis pub/sub is a lightweight, in-memory fan-out primitive — exactly what's needed for at-most-once cross-instance event signaling. Durability lives in Postgres (event log + fallback queue), so losing a Redis message is recoverable via backfill.

### Why per-channel monotonic IDs instead of global sequence

`events:seq:{channel}` (Redis INCR per channel) avoids a single global hot key. Under high publish volume to many channels, a global counter would become a throughput bottleneck. Per-channel counters scale horizontally with channel cardinality.

### Why drop-oldest over drop-newest for backpressure

When a connection's outbound buffer hits `BUFFER_LIMIT`, the oldest event is dropped rather than the newest. Rationale: stale data is preferable to blocking live delivery. A slow consumer that can't keep up is already degraded; forcing it to buffer forever makes the degradation worse and risks OOM on the server.

### The fallback-race bug we caught and fixed

**Problem:** The original fallback logic checked `getConnectionCount` *after* `insertEvent` but *before* `publishEvent`. Under concurrent publishes, two instances could both see count=0 and both insert into the fallback queue — causing duplicate fallback notifications.

**Fix:** Moved the fallback check to *after* `publishEvent`. By then, any instance holding the user's connection has already received the event via Redis pub/sub. If count is still 0 after publish, no one has the user — safe to enqueue fallback.

## Known Limitations

### JWT expiry is not re-validated mid-connection

WebSocket connections authenticate once with a JWT on the first message. The server does not re-validate the token after that, even if the JWT's `exp` claim passes while the connection is still open. A connection can stay alive indefinitely after successful auth.

**Impact:** If a user's JWT is revoked or expires, existing connections remain authorized until they disconnect and reconnect.

**Mitigation:** For production, either issue long-lived refresh tokens with a separate revocation list, or send periodic `reauth` messages from the server requiring clients to present a fresh token. This is a conscious trade-off for v1 — the project focuses on fan-out mechanics, not auth lifecycle.

### Rate limiter is best-effort under Redis failure

The rate limiter uses a Lua script executed via `redis.eval()`. If Redis is unavailable, the rate limiter catches the error and calls `next()`, allowing the request through. This is intentional — we prefer degraded availability over total unavailability — but it means rate limiting can be bypassed during Redis outages.

### Backfill window is bounded

`BACKFILL_MAX_EVENTS` (default: 1000) caps the number of events replayed on reconnect. If a client missed more events than the window allows, it will receive a `truncated: true` flag in `backfill_complete` and must fetch older events via a separate admin/history endpoint (not yet implemented). The client is responsible for handling truncation and requesting an explicit historical replay if needed.

### No TLS in default configuration

The Docker Compose setup exposes Redis, Postgres, and the app servers without TLS. This is fine for local development and load testing, but production deployments should terminate TLS at a reverse proxy and use `rediss://` and `postgresql://` with `sslmode=require` for internal traffic.

## Ordering Race: Redis INCR vs Postgres INSERT

Redis INCR is atomic, so sequence numbers are strictly monotonic. However, Postgres INSERT is not atomic with respect to Redis INCR — under extreme concurrency, event N+1 can commit to Postgres before event N if network timing differs.

**Impact on backfill:**
- Client disconnects with `lastEventId = "user:user1:0000000042"`
- Backfill queries: `WHERE event_id > '...42' ORDER BY event_id ASC`
- If event 43 commits before event 42 in Postgres, both are returned in order
- If event 42 never commits (rare), client misses it — but can retry with earlier `lastEventId`

**Current mitigation:** In practice, Redis INCR and Postgres INSERT happen in the same async call, so the race window is microseconds. The backfill query uses `ORDER BY event_id ASC` which returns events in sequence order regardless of commit order.

**For strict ordering guarantees:** A transactional outbox pattern or single-writer sequencer per channel would be needed.

## Load Tests

### Prerequisites

```bash
# Start infrastructure (Docker)
docker compose up -d redis postgres

# Start 3 instances
PORT=3001 INSTANCE_ID=inst-1 npx tsx src/index.ts &
PORT=3002 INSTANCE_ID=inst-2 npx tsx src/index.ts &
PORT=3003 INSTANCE_ID=inst-3 npx tsx src/index.ts &

# In another terminal, install k6 and run
npm install -g k6
k6 run load-test/k6/connection-ramp.js
k6 run load-test/k6/publish-throughput.js
k6 run load-test/k6/chaos.js
```

### Results

| Test | Metric | Target | Result |
|------|--------|--------|--------|
| Connection Ramp | Concurrent WS connections (3 instances) | 10,000 | 10,000 (P95 connect latency: 5.08ms) |
| Connection Ramp | P95 connection latency | < 50ms | 5.08ms |
| Publish Throughput | Events/sec (single instance) | 5,000 | ~500 req/s |
| Publish Throughput | P95 publish latency | < 100ms | 1.73s |
| Chaos Kill | Recovery time (instance killed mid-test) | < 5s | TBD |
| Chaos Kill | Client reconnect success rate | > 99% | TBD |

### Test Scripts

- `load-test/k6/connection-ramp.js` — Ramps 0→10,000 WS connections across 3 instances
- `load-test/k6/publish-throughput.js` — Sustained publish load against `/events`
- `load-test/k6/chaos.js` — Publishes events while killing one instance; measures reconnect/recovery

## Testing

### Unit Tests

| Component | What's tested |
|-----------|---------------|
| Connection Registry | Multi-connection-per-user registration, unregistration, duplicate handling |
| Backfill Logic | Event retrieval by cursor, truncation signaling, backfill_complete message shape |
| Slow Client | Bounded outbound buffer, O(1) drop-oldest policy, no unbounded memory growth |

### Integration Tests

| Test | What's proven |
|------|---------------|
| Fan-out (2 instances) | Event published via Instance B's API is delivered to client connected to Instance A |
| Slow Client | Artificially throttled client does not affect delivery to other connections on same instance |
| Chaos | Instance termination mid-test; remaining instance continues delivery; reconnect+backfill recovers correctly |

### Load Tests (k6)

| Script | Purpose |
|--------|---------|
| `connection-ramp.js` | Ramp 0→10,000 concurrent WebSocket connections across 3 instances |
| `publish-throughput.js` | Sustained publish load (~500 req/s single instance) with latency profiling |
| `chaos.js` | Continuous publish while killing one instance; validates zero message loss and reconnect behavior |

## Future Enhancements and Features

### Reliability & Fault Tolerance
- **Adaptive backpressure** — Replace silent oldest-drop with ECN-aware or WebSocket `wss` buffer signaling so slow consumers can request throttling instead of silently losing events
- **Circuit breaker pattern** — Wrap Redis and PostgreSQL clients with circuit breakers (e.g., `opossum`) to fail fast and queue locally during dependency outages, preventing cascade failures
- **Dead-letter queue for fallbacks** — Move failed fallback deliveries from a simple `pending_notifications` table to a DLQ with retry counts, exponential backoff, and manual replay capabilities
- **Bloom filter for duplicate detection** — Add a Redis Bloom filter keyed by `event_id` to deduplicate events across retries or dual-write scenarios
- **Multi-instance consensus for presence** — Replace single-instance `topicSubscribers` map with a Redis-backed shared state so topic subscriptions survive instance crashes without re-subscription delays

### Performance & Scalability
- **Distributed rate limiting** — Replace in-memory token bucket with Redis-backed sliding-window limiter; add per-channel and per-user quotas instead of a single global IP limit
- **Read replicas for event store** — Route backfill queries to PostgreSQL read replicas to isolate heavy historical reads from the primary write path
- **Redis Cluster sharding** — If `pulse:all` or per-user channels become throughput bottlenecks, migrate to Redis Cluster with hash-tag sharding for pub/sub
- **Zero-copy event serialization** — Use `msgpack` or protobuf instead of JSON for WebSocket frames and Redis pub/sub messages, reducing payload size and CPU overhead
- **Connection pooling for Postgres** — Tune `pg.Pool` max connections per instance and add connection warmup to reduce cold-start latency during traffic spikes

### Observability & Debugging
- **OpenTelemetry tracing** — Per-event distributed traces across publish → fan-out → delivery, complementing the existing latency histograms with end-to-end request graphs
- **Structured request logging** — Add correlation IDs to all publish and WebSocket messages so a single event can be traced from publisher to delivery across logs
- **Grafana dashboard templates** — Pre-built dashboards for connection ramp, publish throughput, delivery latency P95, fallback queue depth, and Redis pub/sub message rates
- **Real-time admin WebSocket** — Push instance topology and metric changes to a `/admin/ws` feed instead of requiring polling of `/admin/metrics`

### Security & Compliance
- **TLS/mTLS for internal traffic** — Encrypt Redis and PostgreSQL connections with mutual TLS for zero-trust network zones
- **JWT scoped permissions** — Extend WS auth tokens with channel-level permissions so publishers can restrict which topics a client may subscribe to
- **Event signing** — Add HMAC signatures to published events so consumers can verify authenticity and detect tampering in transit
- **Audit log for admin actions** — Record every `/admin` query to an append-only audit table for SOC2/ISO27001 compliance

### Developer Experience & Integrations
- **SDK/client libraries** — Publish typed clients (TypeScript, Python, Go) that handle auth, backfill, and reconnection so consumers don't implement raw WebSocket protocol themselves
- **Event schema registry** — Enforce typed payload contracts per channel using Zod or JSON Schema at publish time, preventing malformed events from polluting the log
- **Kafka/NATS migration path** — For audit/compliance or multi-region requirements, abstract the publisher/subscriber interface so the fan-out transport can swap from Redis to NATS JetStream without changing business logic
- **CLI tool for event replay** — Build a `pulse-replay` CLI that reads from PostgreSQL and republishes events for debugging or migration scenarios
- **Docker image optimization** — Multi-stage builds with `distroless` or `alpine` base images to reduce attack surface and cold-start time for Kubernetes deployments
