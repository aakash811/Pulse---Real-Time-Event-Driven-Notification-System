# architecture.md — Pulse

## 1. High-Level Architecture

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

## 2. Request/Event Flow

### 2.1 Connect flow

1. Client opens WebSocket connection to `ws://localhost:3001/ws`
2. Client sends first message: `{ "type": "auth", "token": "<jwt>" }` (or set `SKIP_WS_AUTH=true` to bypass auth in non-production environments)
3. Server verifies JWT with timing-safe comparison, resolves user ID and channel permissions
4. Server creates `Connection` object, registers in local in-memory registry: `userId → Set<Connection>`
5. Server updates presence in Redis: `presence:{userId}` incremented with TTL, publishes presence change if first connection
6. Server initializes backpressure buffer, starts heartbeat ping/pong loop
7. If client sent `lastEventId`, server triggers backfill from Postgres event log
8. Server responds with `{ "type": "connected", ... }`

### 2.2 Publish flow

1. Publisher service calls `POST /events` with `{channel, payload, targetUserId?}`
2. Rate limiter checks hierarchical limits: global IP (100/min), per-channel (50/min), per-user (30/min) via Redis Lua script
3. API key verified with `crypto.timingSafeEqual`, Zod schema validates `channel` and `targetUserId` format
4. Publish API assigns monotonic event ID per channel via Redis Lua `INCR` (atomic, no race)
5. Event persisted to Postgres event log with `target_user_id`
6. Bloom filter checked for duplicate `event_id` (optional)
7. Event published to Redis pub/sub channels:
   - If `targetUserId` present: `user:{userId}` + `pulse:all`
   - If topic channel: `topic:{topic}`
8. **Every instance** subscribed to that Redis channel receives it via subscriber
9. Each instance checks its **local** connection registry:
   - For `pulse:all` messages: `registry.getConnections(targetUserId)` → O(1) lookup
   - For topic messages: `topicSubscribers.get(channel)` → O(1) lookup, then `registry.getConnection(connectionId)` → O(1) per subscriber
10. Matching connections receive event via `Connection.send()`:
    - If socket ready → send immediately
    - If buffer full → drop oldest (O(1) head pointer advance), increment `events_dropped` metric
    - Otherwise → queue in outbound buffer
11. Circuit breakers (`opossum`) wrap Redis and Postgres operations to fail fast during outages
12. If presence check shows zero connections for target user, event written to fallback queue (`pending_notifications` table)

### 2.3 Disconnect / reconnect flow

1. On disconnect (clean close, timeout via missed heartbeats, or server shutdown):
   - Server removes connection from registry
   - Clears topic subscriptions from Redis consensus set
   - Decrements Redis presence counter
   - If count hits zero, mark user offline, publish presence change
2. On reconnect:
   - Client sends `{ "type": "auth", token, lastEventId }`
   - Server verifies JWT, registers in registry, refreshes presence TTL
   - Server queries Postgres: `SELECT * FROM events WHERE channel = $1 AND event_id > $2 ORDER BY event_id ASC LIMIT $3`
   - Returns missed events with `type: "backfill"` (10ms spacing to avoid burst)
   - Sends `type: "backfill_complete"` with `truncated` flag if window exceeded
   - Client can request older events via admin/history endpoint (not yet implemented)
   - Server subscribes to live Redis channels, resumes delivery

## 3. Module Map

```
src/
├── index.ts                     # Entrypoint: HTTP + WS server, graceful shutdown
├── config/
│   └── index.ts                 # Env-driven config, fail-closed required vars
├── logger.ts                    # Pino logger with child bindings
├── types.ts                     # Event, ConnectionLike, FallbackNotification
├── types/
│   ├── opossum.d.ts             # Circuit breaker type declarations
│   └── nats-kafka.d.ts          # NATS/Kafka transport type declarations
│
├── api/
│   ├── publish.route.ts         # POST /events with rate limiting + API key auth
│   ├── presence.api.ts          # GET /presence/:userId
│   ├── admin.route.ts           # GET /admin/instances, GET /admin/metrics
│   └── rate-limit.ts            # Redis-backed sliding window with hierarchical limits
│
├── ws/
│   ├── server.ts                # WS upgrade, auth, graceful disconnect
│   ├── connection.ts            # Connection class: buffer, heartbeat, channels
│   ├── registry.ts              # In-memory connection registry (userId -> Set<Connection>)
│   ├── heartbeat.ts             # Global heartbeat checker for stale connections
│   └── backpressure-signaling.ts # Adaptive backpressure: throttle/buffer_full signals
│
├── fanout/
│   ├── channels.ts              # Redis client, channel naming helpers
│   ├── redis-cluster.ts         # Redis Cluster mode support
│   ├── redis-tls.ts             # Redis TLS client factory
│   ├── publisher.ts             # Publishes to Redis with pipeline, metrics
│   ├── subscriber.ts            # Redis subscriber, routes to local registry
│   └── transport.ts             # Abstraction: Redis / NATS / Kafka backends
│
├── events/
│   ├── event.model.ts           # Event shape, createEvent factory
│   ├── event.store.ts           # Postgres pool, init schema, insert, backfill query
│   ├── backfill.ts              # Backfill logic with truncation signaling
│   ├── read-replica.ts          # Optional read replica pool for backfill
│   └── schema-registry.ts       # Zod-based per-channel schema validation with versioning
│
├── presence/
│   ├── presence.service.ts      # Redis presence: setUserOnline/Offline, refresh, query
│   └── consensus.ts             # Redis-backed topic subscription consensus
│
├── fallback/
│   └── fallback.queue.ts        # pending_notifications table, DLQ operations
│
├── auth/
│   ├── permissions.ts           # JWT scoped channel permissions
│   └── jwt-revocation.ts        # Redis-backed token revocation list
│
├── security/
│   └── event-signing.ts         # HMAC-SHA256 event signing with key rotation
│
├── serialization/
│   ├── msgpack.ts               # Optional msgpack serialization
│   └── protobuf.ts              # Optional protobuf serialization
│
├── metrics/
│   └── prometheus.ts             # prom-client metrics: connections, events, latency, drops
│
├── resilience/
│   └── circuit-breaker.ts        # opossum circuit breakers for Redis and Postgres
│
├── dedup/
│   └── bloom-filter.ts           # Redis Bloom filter for duplicate event detection
│
├── audit/
│   └── audit.log.ts              # audit_log table for admin actions
│
├── admin/
│   └── admin-ws.ts               # Real-time admin WebSocket with diff snapshots
│
├── observability/
│   └── tracing.ts                # OpenTelemetry tracing with WS instrumentation
│
├── middleware/
│   └── correlation-id.ts         # Correlation ID middleware for HTTP requests
│
├── cli/
│   └── replay.ts                 # pulse-replay CLI for event replay
│
└── packages/
    └── pulse-client/             # TypeScript SDK for consumers
        └── src/
            ├── client.ts         # PulseClient with auto-reconnect and backfill
            ├── index.ts          # Public exports
            └── types.ts          # ConnectionState, BackpressureSignal, AdminSnapshot
```

## 4. Key Algorithms

### 4.1 Per-channel sequence generation

```
getNextEventSeq(channel):
  key = events:seq:{channel}
  return Redis Lua EVAL:
    local seq = redis.call('INCR', key)
    return seq
```

Atomic INCR inside Lua eliminates round-trip gap. Per-channel keys avoid global hot spot.

### 4.2 Hierarchical rate limiting

```
rateLimit(request):
  keys = [
    ratelimit:{ip},
    ratelimit:channel:{channel},
    ratelimit:user:{targetUserId}
  ]
  return Redis Lua EVAL(keys, limits):
    for each key:
      HMGET count, resetAt
      if expired: reset to 0
      if count >= limit: return 0
      increment count, set EXPIRE
    return 1 (allowed)
```

Single Lua script ensures all three limits are checked atomically. Response headers reveal which limit was hit via `X-RateLimit-Limit`.

### 4.3 O(1) topic fan-out

```
Old: O(S × C × U)
  for each subscriber:
    for each user's connections:
      for each connection:
        if match: send

New: O(S × C)
  topicSubscribers: Map<channel, Set<connectionId>>
  registry: Map<userId, Set<Connection>>
  registry.byConnectionId: Map<connectionId, Connection>

  for each connectionId in topicSubscribers[channel]:
    conn = registry.byConnectionId.get(connectionId)
    if conn: conn.send(event)
```

### 4.4 Backpressure buffer

```
send(event):
  if socket.readyState === OPEN:
    socket.send(event)
    return true
  
  if bufferLength >= BUFFER_LIMIT:
    bufferHead++  // O(1) drop oldest
    eventsDropped.inc()
  
  buffer.push(event)
  return false
```

Head pointer advancement avoids `Array.shift()` O(n) re-indexing.

## 5. Data Stores

### 5.1 PostgreSQL

**Tables:**
- `events` — durable event log with `channel`, `event_id`, `payload` (JSONB), `created_at`, `target_user_id`
- `pending_notifications` — fallback queue with `user_id`, `event_id`, `payload`, `status`, `retry_count`, `last_error`
- `audit_log` — admin action audit trail with `actor`, `action`, `resource`, `details`, `ip_address`, `user_agent`

**Indexes:**
- `idx_events_channel_event_id` — backfill queries
- `idx_events_channel_created_at` — time-range scans
- `idx_pending_user_status` — fallback queue lookups
- `idx_audit_actor_action` — audit log queries

### 5.2 Redis

**Keys:**
- `events:seq:{channel}` — per-channel monotonic sequence
- `ratelimit:{ip}` / `ratelimit:channel:{channel}` / `ratelimit:user:{userId}` — rate limit counters
- `presence:{userId}` — presence count with TTL
- `events:bloom` — Bloom filter for duplicate detection
- `topic:subscribers:{channel}` — Redis Set of connection IDs for consensus
- `jwt:revoked:{jti}` — revoked token TTL keys

**Pub/Sub channels:**
- `pulse:all` — fan-out bus for all user-targeted events
- `user:{userId}` — direct user channel
- `topic:{topic}` — topic-based pub/sub

## 6. Tech Stack

| Layer             | Choice                                                                            | Why                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language          | TypeScript / Node.js                                                              | Strong async I/O fit for WS workloads                                                                                                                                                                  |
| WebSocket library | `ws` (raw)                                                                        | Build registry/fan-out yourself — that's the point of the project                                                                                                                                      |
| Fan-out / pub-sub | Redis (`ioredis`) + Cluster/TLS support                                           | Simple pub/sub primitive; also reused for presence, rate limiting, bloom filter, consensus                                                                                                              |
| Durable event log | PostgreSQL + optional read replica                                                | Ordered, queryable, bounded-retention log for backfill; also home for fallback queue and audit log                                                                                                      |
| Metrics           | `prom-client` + Prometheus + Grafana                                              | Standard observability stack                                                                                                                                                                            |
| Auth              | `jsonwebtoken` + scoped permissions + revocation list                             | Keep auth scope small; channel-level access control                                                                                                                                                     |
| Resilience        | `opossum` circuit breakers                                                        | Fail fast during dependency outages, prevent cascade failures                                                                                                                                          |
| Serialization     | JSON (default) + msgpack + protobuf (optional)                                   | Zero-copy serialization for smaller payloads                                                                                                                                                            |
| Observability     | OpenTelemetry (optional) + correlation IDs                                       | Distributed tracing across HTTP, Redis, and WebSocket                                                                                                                                                   |
| Containerization  | Docker Compose, multi-instance + production Dockerfile                            | Prove horizontal scaling; production-ready image                                                                                                                                                        |

## 7. Production Readiness Checklist

- [x] Circuit breakers for external dependencies
- [x] Graceful shutdown with connection drain
- [x] Health checks with dependency verification
- [x] Rate limiting (global + per-channel + per-user)
- [x] Authentication + authorization
- [x] Audit logging
- [x] TLS support (Redis + PostgreSQL)
- [x] Connection pooling with warmup
- [x] Backpressure with bounded buffers
- [x] Reconnection with backfill
- [x] Prometheus metrics + Grafana dashboards
- [x] Load tests (connection ramp, publish throughput, chaos)
- [x] CI pipeline (GitHub Actions)
- [x] Multi-stage Dockerfile with non-root user
- [x] Structured logging with correlation IDs
- [x] Event signing with key rotation
- [x] Schema validation with versioning
- [x] Bloom filter for deduplication
- [x] Dead-letter queue for fallbacks
- [x] Transport abstraction (Redis/NATS/Kafka)
- [x] TypeScript client SDK
