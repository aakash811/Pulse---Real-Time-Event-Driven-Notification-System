# Pulse — Real-Time Event-Driven Notification Service

## Architecture

```mermaid
graph TB
    subgraph "Publishers"
        OrderService["Order Service"]
        PaymentService["Payment Service"]
        AdminPanel["Admin Panel"]
    end

    subgraph "Pulse Cluster"
        LB["Load Balancer<br/>(optional)"]
        InstanceA["Instance A<br/>Port 3001"]
        InstanceB["Instance B<br/>Port 3002"]
        InstanceC["Instance C<br/>Port 3003"]
    end

    subgraph "Data Stores"
        Redis["Redis<br/>Pub/Sub + Presence + Bloom + Consensus"]
        Postgres["Postgres<br/>Event Log + Fallback + Audit + Read Replica"]
        Prometheus["Prometheus + Grafana"]
    end

    OrderService -->|POST /events| LB
    PaymentService -->|POST /events| LB
    AdminPanel -->|POST /events| LB

    LB --> InstanceA
    LB --> InstanceB
    LB --> InstanceC

    InstanceA <-->|Pub/Sub + Presence| Redis
    InstanceB <-->|Pub/Sub + Presence| Redis
    InstanceC <-->|Pub/Sub + Presence| Redis

    InstanceA -->|Durable Log| Postgres
    InstanceB -->|Durable Log| Postgres
    InstanceC -->|Durable Log| Postgres

    InstanceA -->|Metrics| Prometheus
    InstanceB -->|Metrics| Prometheus
    InstanceC -->|Metrics| Prometheus
```

**Core principle:** no server instance needs to know about any other instance directly. Redis pub/sub is the only cross-instance coordination point. Each instance only needs to know "which of _my own_ connections care about this event" — that's what makes it horizontally scalable.

## Why raw `ws` over `socket.io`

`socket.io` bundles rooms, adapters, and reconnection logic that would otherwise _be_ the project. Using it would mean demoing a library's design instead of your own. Raw `ws` + hand-built registry/fan-out is slower to build but is the actual thing an interviewer wants to hear you explain.

## Tech Stack

| Layer             | Choice                                                                            | Why                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language          | TypeScript / Node.js                                                              | Consistency with other backend projects, strong async I/O fit for WS workloads                                                                                                                          |
| WebSocket library | `ws` (raw)                                                                        | Avoid `socket.io` — it hides the exact mechanics (rooms, adapters) you're trying to prove you understand. Raw `ws` forces you to build the registry/fan-out yourself, which is the point of the project |
| Fan-out / pub-sub | Redis (`ioredis`)                                                                 | Simple, well-understood pub/sub primitive; also reused for presence state (TTL-based keys)                                                                                                              |
| Durable event log | PostgreSQL                                                                        | Ordered, queryable, bounded-retention log for backfill; also home for the fallback queue table                                                                                                          |
| Metrics           | `prom-client` + Prometheus + Grafana                                              | Same observability stack as gateway project — reuse the pattern, don't reinvent                                                                                                                         |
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
- `GET /admin/ws` — Real-time admin WebSocket feed (requires `X-Admin-Key`)
- `GET /health` — Health check with dependency verification
- `ws://localhost:3001/ws` — WebSocket connection (auth via first message)
- `POST /admin/schema/register` — Register event schema for a channel (requires `X-Admin-Key`)

## WebSocket Auth Flow

1. Connect to `ws://localhost:3001/ws` (no token in URL)
2. Send first message: `{ "type": "auth", "token": "<jwt>" }` (or set `SKIP_WS_AUTH=true` to bypass auth in non-production environments)
3. Server verifies JWT with timing-safe comparison, resolves user ID and channel permissions
4. Server responds with `{ "type": "connected", ... }`
5. Subsequent `auth` messages close the connection with code 4001

## Metrics

- `GET /metrics` — Prometheus metrics endpoint (mounted on main HTTP port)

## Testing

```bash
npm test
```

## Environment Variables

| Variable                 | Required | Description                                                              |
| ------------------------ | -------- | ------------------------------------------------------------------------ |
| `PORT`                   | No       | HTTP/WebSocket server port (default: 3001)                               |
| `REDIS_URL`              | No       | Redis connection string (default: redis://localhost:6379)                |
| `REDIS_CLUSTER_URLS`     | No       | Comma-separated Redis cluster nodes (enables cluster mode)               |
| `REDIS_CLUSTER_PASSWORD` | No       | Redis cluster password (optional)                                        |
| `REDIS_TLS_ENABLED`      | No       | Enable TLS for Redis connections (default: false)                        |
| `REDIS_TLS_CA`           | No       | Redis TLS CA certificate (PEM)                                           |
| `REDIS_TLS_CERT`         | No       | Redis TLS client certificate (PEM)                                       |
| `REDIS_TLS_KEY`          | No       | Redis TLS client key (PEM)                                               |
| `POSTGRES_URL`           | **Yes**  | Postgres connection string                                               |
| `POSTGRES_READ_URL`      | No       | Postgres read replica connection string                                  |
| `JWT_SECRET`             | **Yes**  | JWT verification secret                                                  |
| `PUBLISH_API_KEY`        | **Yes**  | API key for `/events` endpoint (fail-closed if unset)                    |
| `ADMIN_API_KEY`          | No       | API key for `/admin/*` endpoints (no auth if unset)                      |
| `EVENT_SIGNING_ENABLED`  | No       | Enable HMAC event signing (default: false)                               |
| `EVENT_SIGNING_SECRET`   | No       | HMAC secret for event signing                                            |
| `INSTANCE_ID`            | No       | Unique instance identifier (auto-generated)                              |
| `HEARTBEAT_INTERVAL_MS`  | No       | Heartbeat ping interval (default: 30000)                                 |
| `HEARTBEAT_TIMEOUT_MS`   | No       | Timeout for missing pong (default: 60000)                                |
| `BACKFILL_MAX_EVENTS`    | No       | Max events to backfill on reconnect (default: 1000)                      |
| `BUFFER_LIMIT`           | No       | Max outbound buffer per connection (default: 100)                        |
| `SKIP_WS_AUTH`           | No       | Bypass JWT auth for load testing (blocked in production; default: false) |
| `OTEL_ENABLED`           | No       | Enable OpenTelemetry distributed tracing (default: false)                |
| `ADMIN_WS_ENABLED`       | No       | Enable admin WebSocket server (default: true)                            |
| `EVENT_SIGNING_ENABLED`  | No       | Enable HMAC event signing (default: false)                               |
| `EVENT_SIGNING_SECRET`   | No       | HMAC secret for event signing                                            |
| `SCHEMA_REGISTRY_ENABLED`| No       | Enable per-channel Zod schema validation (default: false)                |
| `JWT_REVOCATION_ENABLED` | No       | Enable Redis-backed JWT revocation list (default: false)                 |
| `POSTGRES_TLS_ENABLED`   | No       | Enable SSL for PostgreSQL connections (default: false)                   |
| `BLOOM_FILTER_ENABLED`   | No       | Enable Redis Bloom filter for duplicate detection (default: false)       |

## Admin & Observability

- `GET /admin/instances` — Per-instance connection counts and unique user counts (requires `X-Admin-Key` header)
- `GET /admin/metrics` — Raw metrics snapshot (connections, events, fallback queue depth) (requires `X-Admin-Key` header)
- `ws://localhost:3001/admin/ws` — Real-time admin WebSocket feed pushing instance topology and metric snapshots (requires `X-Admin-Key` header)

## Rate Limiting

`/events` uses a Redis-backed hierarchical sliding window with a Lua script for atomicity:

- **Global IP cap:** 100 requests/minute per source IP
- **Per-channel cap:** 50 requests/minute per channel
- **Per-user cap:** 30 requests/minute per target user

All three limits are checked in a single Redis Lua script. Returns `429` with `Retry-After` header when any limit is exceeded. Limits are global across all instances, not per-process.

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

**Problem:** The original fallback logic checked `getConnectionCount` _after_ `insertEvent` but _before_ `publishEvent`. Under concurrent publishes, two instances could both see count=0 and both insert into the fallback queue — causing duplicate fallback notifications.

**Fix:** Moved the fallback check to _after_ `publishEvent`. By then, any instance holding the user's connection has already received the event via Redis pub/sub. If count is still 0 after publish, no one has the user — safe to enqueue fallback.

## Known Limitations

### JWT expiry is not re-validated mid-connection

WebSocket connections authenticate once with a JWT on the first message. The server does not re-validate the token after that, even if the JWT's `exp` claim passes while the connection is still open. A connection can stay alive indefinitely after successful auth.

**Impact:** If a user's JWT is revoked or expires, existing connections remain authorized until they disconnect and reconnect.

**Mitigation:** For production, either issue long-lived refresh tokens with a separate revocation list, or send periodic `reauth` messages from the server requiring clients to present a fresh token. This is a conscious trade-off for v1 — the project focuses on fan-out mechanics, not auth lifecycle.

### Backfill window is bounded

`BACKFILL_MAX_EVENTS` (default: 1000) caps the number of events replayed on reconnect. If a client missed more events than the window allows, it will receive a `truncated: true` flag in `backfill_complete` and must fetch older events via a separate admin/history endpoint (not yet implemented). The client is responsible for handling truncation and requesting an explicit historical replay if needed.

### Rate limiter is best-effort under Redis failure

The rate limiter uses a Lua script executed via `redis.eval()`. If Redis is unavailable, the rate limiter catches the error and calls `next()`, allowing the request through. This is intentional — we prefer degraded availability over total unavailability — but it means rate limiting can be bypassed during Redis outages.

### No client-side resend on slow consumer

When an outbound buffer hits `BUFFER_LIMIT`, the oldest event is dropped (not resent). The client has no way to know it missed an event other than detecting gaps in `event_id` sequence and requesting backfill. This is acceptable for at-most-once delivery semantics but would need ack/replay for strict guarantees.

### Postgres INSERT vs Redis INCR ordering gap

Redis INCR is atomic, so sequence numbers are strictly monotonic. However, Postgres INSERT is not atomic with respect to Redis INCR — under extreme concurrency, event N+1 can commit to Postgres before event N if network timing differs. In practice the race window is microseconds because both operations happen in the same async call. For strict ordering guarantees, a transactional outbox pattern or single-writer sequencer per channel would be needed.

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

| Test               | Metric                         | Target  | Result                                 |
| ------------------ | ------------------------------ | ------- | -------------------------------------- |
| Connection Ramp    | Concurrent WS connections      | 10,000  | 10,000 established                     |
| Connection Ramp    | P95 connect latency            | < 50ms  | 4.78ms                                 |
| Connection Ramp    | Test duration                  | 6m30s   | Completed with 100% connection success |
| Publish Throughput | Total requests                 | —       | 73,589 over 3m00s                      |
| Publish Throughput | Requests/sec (single instance) | 5,000   | ~409 req/s                             |
| Publish Throughput | P95 publish latency            | < 100ms | 2.04s                                  |
| Publish Throughput | Success rate                   | 100%    | 100% (0 failures)                      |
| Chaos Kill         | Total requests                 | —       | 48,991 over 5m00s                      |
| Chaos Kill         | P95 health check latency       | < 100ms | 22.54ms                                |
| Chaos Kill         | P95 publish latency            | < 100ms | 22.54ms                                |
| Chaos Kill         | Success rate                   | 100%    | 100% (0 failures)                      |

### Test Scripts

- `load-test/k6/connection-ramp.js` — Ramps 0→10,000 WS connections across 3 instances
- `load-test/k6/publish-throughput.js` — Sustained publish load (~409 req/s single instance) with latency profiling
- `load-test/k6/chaos.js` — Continuous publish + health checks for 5 minutes; validates zero message loss and low latency under sustained load

## Testing

### Unit Tests

| Component           | What's tested                                                                    |
| ------------------- | -------------------------------------------------------------------------------- |
| Connection Registry | Multi-connection-per-user registration, unregistration, duplicate handling       |
| Backfill Logic      | Event retrieval by cursor, truncation signaling, backfill_complete message shape |
| Slow Client         | Bounded outbound buffer, O(1) drop-oldest policy, no unbounded memory growth     |

### Integration Tests

| Test                  | What's proven                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Fan-out (2 instances) | Event published via Instance B's API is delivered to client connected to Instance A                         |
| Slow Client           | Artificially throttled client does not affect delivery to other connections on same instance                |
| Chaos                 | Instance termination mid-test; remaining instance continues delivery; reconnect+backfill recovers correctly |

### Load Tests (k6)

| Script                  | Purpose                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| `connection-ramp.js`    | Ramp 0→10,000 concurrent WebSocket connections across 3 instances                                 |
| `publish-throughput.js` | Sustained publish load (~409 req/s single instance) with latency profiling                        |
| `chaos.js`              | Continuous publish while killing one instance; validates zero message loss and reconnect behavior |

## Implemented Enhancements

### Reliability & Fault Tolerance

- **Circuit breaker pattern** — Redis and PostgreSQL clients wrapped with `opossum` circuit breakers (timeout: 3s/5s, error threshold: 50%, reset: 10s/15s). Prevents cascade failures during dependency outages.
- **Dead-letter queue for fallbacks** — `pending_notifications` table now includes `retry_count`, `last_error`, and `status` transitions (`pending` → `delivered` | `failed`). New functions: `markFallbackDelivered()`, `markFallbackFailed()`, `getPendingFallbacks()`.
- **Bloom filter for duplicate detection** — Redis Bloom filter (`events:bloom`) keyed by `event_id` with capacity 100k and error rate 0.1%. Functions: `initBloomFilter()`, `isEventDuplicate()`, `markEventSeen()`.
- **Adaptive backpressure** — ECN-aware backpressure signaling via `backpressure-signaling.ts`. Slow consumers receive `throttle`/`buffer_full` signals before events are dropped.
- **Multi-instance consensus for presence** — Topic subscriptions now stored in Redis with TTL-based expiry (`presence-consensus.ts`). Survives instance crashes without re-subscription delays.

### Observability & Debugging

- **Structured request logging** — Correlation ID middleware (`X-Correlation-ID` or auto-generated UUID) added to all HTTP requests. Logs now include request-scoped IDs for tracing publish → fan-out → delivery.
- **OpenTelemetry tracing** — Optional distributed tracing via `@opentelemetry/sdk-node` with OTLP export. Enable with `OTEL_ENABLED=true`. Tracks publish API, Redis operations, and WebSocket delivery.
- **Audit log for admin actions** — New `audit_log` table records actor, action, resource, details, IP, and user agent. Initialized via `initAuditLog()`.
- **Real-time admin WebSocket** — Admin WS server at `/admin/ws` pushes instance topology and metric snapshots to connected clients. Requires `X-Admin-Key` authentication.

### Performance & Scalability

- **PostgreSQL connection pooling** — `pg.Pool` configured with `max: 10` connections per pool. Separate pools for event store and fallback queue to isolate workloads.
- **Multi-stage Dockerfile** — Production-ready multi-stage build using `node:20-alpine`. Builder stage installs deps and compiles TypeScript; runtime stage runs as non-root `pulse` user (UID 1001).
- **Read replicas for event store** — Backfill queries can route to a read replica pool (`src/events/read-replica.ts`). Enable with `POSTGRES_READ_URL`.
- **Redis Cluster sharding** — Cluster mode support via `src/fanout/redis-cluster.ts`. Enable with `REDIS_CLUSTER_URLS` or `REDIS_CLUSTER_NODES`.
- **Zero-copy event serialization** — Optional msgpack serialization via `src/serialization/msgpack.ts` and protobuf via `src/serialization/protobuf.ts` for smaller payloads on the wire.
- **Distributed rate limiting** — Redis-backed sliding window with Lua script for atomicity (`src/api/rate-limit.ts`). Global across all instances, not per-process. Supports hierarchical limits: global IP cap, per-channel cap, and per-user cap.
- **Connection pool warmup** — Pre-creates PostgreSQL connections on startup to eliminate cold-start latency spikes.

### Security & Compliance

- **Event schema registry** — Zod-based per-channel schema validation with versioning (`src/events/schema-registry.ts`). Register schemas via `registerSchema(channel, schema, version)`. Publish API validates payloads before persistence.
- **JWT scoped permissions** — Channel-level permissions in JWT claims (`src/auth/permissions.ts`). Supports `canPublish` and `canSubscribe` per channel pattern.
- **Event signing** — HMAC-SHA256 event signing with automatic key rotation (`src/security/event-signing.ts`). Enable with `EVENT_SIGNING_ENABLED=true` and `EVENT_SIGNING_SECRET`. Keys rotate on configurable interval.
- **TLS/mTLS for Redis** — Redis TLS support via `src/fanout/redis-tls.ts`. Enable with `REDIS_TLS_ENABLED=true` and provide `REDIS_TLS_CA`, `REDIS_TLS_CERT`, `REDIS_TLS_KEY`.
- **PostgreSQL TLS** — SSL-enabled connection pool (`src/events/event.store.ts`). Enable with `POSTGRES_TLS_ENABLED=true`.
- **JWT revocation list** — Redis-backed token revocation (`src/auth/jwt-revocation.ts`). Supports single token revocation and bulk user token revocation with TTL.

### Developer Experience & Integrations

- **SDK/client library** — TypeScript client in `packages/pulse-client/` with auto-reconnect, backfill, and typed events.
- **Kafka/NATS abstraction** — Transport abstraction layer in `src/fanout/transport.ts` supporting Redis, NATS, and Kafka backends.
- **CLI tool for event replay** — `pulse-replay` CLI in `src/cli/replay.ts` supports replay by event ID, timestamp (`--since-timestamp`), row offset (`--since-offset`), and dry-run mode.
- **Grafana dashboard templates** — Pre-built dashboards in `grafana/provisioning/` for connection ramp, publish throughput, delivery latency P95, fallback queue depth, and Redis pub/sub message rates.

## Future Enhancements and Features

### Deployment Recommendations (Infrastructure-Level)

These items require infrastructure or OS-level changes, not application code:

- **ECN (Explicit Congestion Notification)** — Kernel-level TCP congestion signaling. Enable via `net.ipv4.tcp_ecn=1` on Linux hosts. Requires no application changes; the kernel handles congestion notification before packet loss occurs.
- **Multi-region active-active fan-out** — Geographic routing with region-local Redis clusters and CRDTs for presence state. This is a 6-month infrastructure project requiring geo-DNS, WAN replication, and conflict resolution. Current architecture is single-region by design.

### Developer Experience & Integrations

- **Python and Go SDKs** — Extend `packages/pulse-client/` with polyglot SDKs for backend services that consume Pulse events
