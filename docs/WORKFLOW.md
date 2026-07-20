# Pulse — System Workflow & Architecture Deep Dive

## Table of Contents

1. [System Overview](#system-overview)
2. [Module Map](#module-map)
3. [Data Flow Diagrams](#data-flow-diagrams)
4. [File & Function Reference](#file--function-reference)
5. [Step-by-Step Workflows](#step-by-step-workflows)
6. [API Reference](#api-reference)
7. [Message Protocols](#message-protocols)

---

## System Overview

Pulse is a **horizontally-scalable real-time notification service** that routes backend-generated events to specific users or topic subscribers across multiple server instances.

### Core Problem Solved

When you have multiple backend services (orders, payments, mentions) that need to push notifications to users in real-time, you need:

1. **Targeted delivery** — event reaches specific user(s), not broadcast to all
2. **Horizontal scaling** — multiple server instances share the load
3. **Offline handling** — events aren't lost when users are disconnected
4. **Ordered replay** — reconnecting clients get missed events in order
5. **Backpressure safety** — slow clients don't crash the system

### Architecture in One Sentence

> Redis pub/sub is the only cross-instance coordination point; each instance only needs to know "which of my own connections care about this event."

---

## Module Map

```mermaid
graph TB
    subgraph "External Publishers"
        OrderService["Order Service"]
        PaymentService["Payment Service"]
        AdminPanel["Admin Panel"]
    end

    subgraph "Pulse Cluster"
        LB["Load Balancer<br/>(optional)"]
        
        subgraph "Instances"
            InstanceA["Instance A<br/>Port 3001"]
            InstanceB["Instance B<br/>Port 3002"]
            InstanceC["Instance C<br/>Port 3003"]
        end
        
        subgraph "Data Stores"
            Redis["Redis<br/>Pub/Sub + Presence + Bloom + Consensus"]
            Postgres["Postgres<br/>Event Log + Fallback + Audit + Read Replica"]
            Prometheus["Prometheus + Grafana"]
        end
    end

    subgraph "Clients"
        Browser["Browser / Mobile App"]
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
    
    Browser <-->|WebSocket| InstanceA
```

---

## Data Flow Diagrams

### 1. Publish Flow (Backend → User)

```mermaid
sequenceDiagram
    participant Backend as Backend Service
    participant API as Publish API
    participant RateLimit as Rate Limiter
    participant Postgres as Postgres
    participant Bloom as Bloom Filter
    participant Redis as Redis Pub/Sub
    participant InstanceA as Instance A
    participant InstanceB as Instance B
    participant Client as Client

    Backend->>API: POST /events<br/>{channel, payload, targetUserId}
    
    Note over API: 1. Auth: X-Publish-Key
    Note over API: 2. Rate limit: hierarchical Lua
    Note over API: 3. Validate: Zod schema
    Note over API: 4. Seq: Redis INCR
    
    API->>Bloom: isEventDuplicate(eventId)
    Bloom-->>API: false
    
    API->>Postgres: INSERT INTO events<br/>(durable log)
    Postgres-->>API: OK
    
    API->>Redis: PUBLISH user:user1
    API->>Redis: PUBLISH pulse:all
    Redis-->>API: OK
    
    par Instance A receives
        Redis->>InstanceA: message on pulse:all
        InstanceA->>InstanceA: registry.getConnections("user1")
        InstanceA->>Client: WS send(event)
    and Instance B receives
        Redis->>InstanceB: message on pulse:all
        InstanceB->>InstanceB: registry.getConnections("user1")
        InstanceB->>InstanceB: [] → no-op
    end
    
    API-->>Backend: 201 {eventId, channel, createdAt}
```

### 2. Connect / Auth Flow

```mermaid
sequenceDiagram
    participant Client as Browser Client
    participant Server as Instance A
    participant Registry as Connection Registry
    participant Redis as Redis
    participant Backfill as Backfill Service

    Client->>Server: WebSocket open
    Server->>Server: Create Connection object
    Server->>Registry: register(userId, connection)
    Server->>Redis: setUserOnline(userId)
    Redis-->>Server: count = 1
    Server->>Server: Start heartbeat timer
    
    Client->>Server: {type: "auth", token: "<jwt>"}
    
    Server->>Server: verifyJwt(token) timing-safe
    Server->>Registry: register(userId, connection)
    Server->>Redis: INCR presence:{userId}
    Redis-->>Server: 1
    
    alt Has lastEventId
        Server->>Backfill: backfillEvents(conn, channel, lastEventId)
        Backfill->>Postgres: SELECT * FROM events WHERE event_id > lastEventId
        Postgres-->>Backfill: missed events
        Backfill->>Client: {type: "backfill", event}
        Backfill->>Client: {type: "backfill", event}
        Backfill->>Client: {type: "backfill_complete"}
    end
    
    Server-->>Client: {type: "connected", connectionId, instanceId}
    
    Client->>Server: {type: "subscribe", channel: "user:user1"}
    Server->>Registry: conn.addChannel(channel)
    Server-->>Client: {type: "subscribed", channel}
```

### 3. Backfill / Reconnect Flow

```mermaid
sequenceDiagram
    participant Client as Client
    participant Server as Instance A
    participant Redis as Redis
    participant Postgres as Postgres
    participant Backend as Backend Service

    Note over Client: User is connected
    Note over Client: Disconnects (tab close)
    
    Client->>Server: WebSocket close
    Server->>Server: registry.unregister(userId, connId)
    Server->>Redis: DECR presence:{userId} → 0
    Server->>Redis: DEL presence:{userId}
    Server->>Redis: PUBLISH presence:changes {online: false}
    
    Note over Server: 3 events published while offline
    Note over Postgres: INSERT INTO events × 3
    Note over Redis: No delivery (no connections)
    
    Note over Client: User reconnects
    Client->>Server: WebSocket open
    Server->>Server: Create new Connection
    Server->>Registry: register(userId, newConn)
    Server->>Redis: setUserOnline(userId)
    
    Client->>Server: {type: "auth", token, lastEventId: "user:user1:0000058625"}
    
    Server->>Postgres: SELECT * FROM events<br/>WHERE channel = 'user:user1'<br/>AND event_id > 'user:user1:0000058625'<br/>ORDER BY event_id ASC LIMIT 1000
    
    Postgres-->>Server: 3 missed events
    
    loop For each missed event
        Server->>Client: {type: "backfill", event}
        Note over Server: 10ms delay between events
    end
    
    Server->>Client: {type: "backfill_complete", lastEventId}
    
    Note over Client: Now subscribed to live events
    Server->>Redis: SUBSCRIBE user:user1
    
    loop Live events
        Redis->>Server: message on user:user1
        Server->>Client: event delivery
    end
```

### 4. Topic Subscription Flow

```mermaid
sequenceDiagram
    participant ClientA as Client A
    participant ClientB as Client B
    participant Server as Instance A
    participant TopicSub as Topic Subscribers Map
    participant Consensus as Redis Consensus
    participant Redis as Redis

    ClientA->>Server: {type: "subscribe", channel: "topic:order:123"}
    Server->>TopicSub: addTopicSubscription(connA1, "topic:order:123")
    Server->>Consensus: addTopicSubscription(connA1, "topic:order:123")
    Server->>Redis: SUBSCRIBE topic:order:123
    Server-->>ClientA: {type: "subscribed", channel}
    
    ClientB->>Server: {type: "subscribe", channel: "topic:order:123"}
    Server->>TopicSub: addTopicSubscription(connB1, "topic:order:123")
    Server-->>ClientB: {type: "subscribed", channel}
    
    Note over Server: Later: backend publishes to topic
    
    Redis->>Server: message on topic:order:123
    
    Server->>TopicSub: topicSubscribers.get("topic:order:123")
    TopicSub-->>Server: Set{connA1, connB1}
    
    par Delivery to Client A
        Server->>ClientA: event
    and Delivery to Client B
        Server->>ClientB: event
    end
```

---

## File & Function Reference

### Configuration Layer

| File                   | Purpose                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/config/index.ts`  | Env-driven config. `POSTGRES_URL`, `JWT_SECRET`, `REDIS_URL`, `PORT`, etc. Throws at startup if required vars missing. |
| `src/logger.ts`        | Pino logger factory. Creates child loggers with module bindings.                                                       |

### WebSocket Layer

| File                          | Purpose                                                                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `src/ws/server.ts`            | WS server bootstrap. Handles upgrade, auth flow, message routing, heartbeat setup, topic subscribe/unsubscribe.                           |
| `src/ws/connection.ts`        | Per-connection state: `connectionId`, `userId`, `socket`, `outboundBuffer`, `channelSubscriptions`, heartbeat timers.                     |
| `src/ws/registry.ts`          | In-memory `Map<userId, Set<Connection>>` + `Map<connectionId, Connection>`. Tracks all connections per user.                              |
| `src/ws/heartbeat.ts`         | Global stale-connection scanner. Runs every `heartbeatIntervalMs`, closes connections where `now - lastPongAt > timeoutMs`.               |
| `src/ws/backpressure-signaling.ts` | Adaptive backpressure: sends `throttle`/`buffer_full` signals to slow consumers before dropping events.                                    |

### Fan-Out Layer

| File                          | Purpose                                                                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/fanout/channels.ts`      | Channel naming conventions: `user:{userId}`, `topic:{name}`, `events:seq:{channel}`, `presence:{userId}`. Also exports the shared `redis` client.                |
| `src/fanout/redis-cluster.ts` | Redis Cluster mode support via `RedisCluster` client.                                                                                                             |
| `src/fanout/redis-tls.ts`     | Redis TLS client factory using `REDIS_TLS_CA`, `REDIS_TLS_CERT`, `REDIS_TLS_KEY`.                                                                                |
| `src/fanout/publisher.ts`     | Publishes events to Redis with pipeline and metrics. `publishEvent` sends to `user:{userId}` + `pulse:all`. `getNextEventSeq` gets monotonic seq from Redis.       |
| `src/fanout/subscriber.ts`    | Subscribes to Redis channels. Routes `pulse:all` messages to user connections. Routes `topic:*` messages to topic subscribers. Maintains `topicSubscribers` map. |
| `src/fanout/transport.ts`     | Abstraction layer supporting Redis, NATS, and Kafka backends.                                                                                                     |

### Event / Backfill Layer

| File                             | Purpose                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/events/event.model.ts`      | `generateEventId(channel, seq)` and `createEvent(channel, payload, targetUserId, seq)`. Event IDs are `channel:000000000N`.           |
| `src/events/event.store.ts`      | Postgres-backed event log. `insertEvent`, `getEventsSince(channel, lastEventId, limit)`, `rowToEvent` mapper. Includes pool warmup.   |
| `src/events/backfill.ts`         | `backfillEvents(connection, channel, lastEventId)`. Queries Postgres, sends missed events with small delay, then `backfill_complete`. |
| `src/events/read-replica.ts`     | Optional read replica pool for backfill queries. Enable with `POSTGRES_READ_URL`.                                                     |
| `src/events/schema-registry.ts`  | Zod-based per-channel schema validation with versioning. `registerSchema(channel, schema, version)`.                                  |

### Presence Layer

| File                                | Purpose                                                                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/presence/presence.service.ts`  | Redis presence: `setUserOnline` (INCR + EXPIRE), `setUserOffline` (DECR + DEL), `isUserOnline`, `getConnectionCount`. Publishes `presence:changes` events. |
| `src/presence/consensus.ts`         | Redis-backed topic subscription consensus. Stores connection IDs in `topic:subscribers:{channel}` Redis Set with TTL.                                      |

### Fallback Layer

| File                                 | Purpose                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `src/fallback/fallback.queue.ts`     | Postgres `pending_notifications` table. `enqueueFallback`, `markDelivered`, `markFailed`, `getPendingFallbacks`.    |

### Resilience Layer

| File                                 | Purpose                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `src/resilience/circuit-breaker.ts`  | `opossum` circuit breakers for Redis and Postgres. Timeouts: 3s/5s, error threshold: 50%, reset: 10s/15s.           |

### Dedup Layer

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/dedup/bloom-filter.ts`       | Redis Bloom filter (`events:bloom`) for duplicate event detection. Capacity 100k, error rate 0.1%.              |

### Auth Layer

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/auth/permissions.ts`         | JWT scoped channel permissions. Supports `canPublish` and `canSubscribe` per channel pattern.                   |
| `src/auth/jwt-revocation.ts`      | Redis-backed token revocation list. `revokeToken`, `isTokenRevoked`, `revokeAllUserTokens`.                     |

### Security Layer

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/security/event-signing.ts`   | HMAC-SHA256 event signing with automatic key rotation. Enable with `EVENT_SIGNING_ENABLED=true`.                 |

### Serialization Layer

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/serialization/msgpack.ts`    | Optional msgpack serialization for smaller payloads.                                                           |
| `src/serialization/protobuf.ts`   | Optional protobuf serialization for schema evolution.                                                           |

### Observability Layer

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/observability/tracing.ts`    | OpenTelemetry tracing with per-message WS span instrumentation. Enable with `OTEL_ENABLED=true`.                |
| `src/metrics/prometheus.ts`       | `prom-client` metrics: connections, events, latency, drops. Mounts `/metrics` on Express.                      |

### Middleware

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/middleware/correlation-id.ts`| Correlation ID middleware for HTTP requests. `X-Correlation-ID` or auto-generated UUID.                         |

### Admin Layer

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/admin/admin-ws.ts`           | Real-time admin WebSocket with diff snapshots. Pushes only state changes to reduce bandwidth.                   |
| `src/api/admin.route.ts`          | `GET /admin/instances`, `GET /admin/metrics`.                                                                  |
| `src/audit/audit.log.ts`          | `audit_log` table for admin actions. `initAuditLog`, `logAuditEvent`.                                           |

### CLI

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/cli/replay.ts`               | `pulse-replay` CLI for event replay by event ID, timestamp (`--since-timestamp`), or row offset (`--since-offset`). |

### SDK

| File                              | Purpose                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `packages/pulse-client/src/client.ts` | TypeScript client with auto-reconnect, backfill, and typed events.                                             |

### Entrypoint

| File           | Purpose                                                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts` | Bootstrap: load config, create Express + WS server, init subsystems (Postgres, Redis, circuit breakers, bloom), start heartbeat, register shutdown handlers. |

---

## Step-by-Step Workflows

### Workflow 1: Backend Publishes Notification to Online User

```mermaid
sequenceDiagram
    participant Backend as Backend Service
    participant API as Publish API
    participant RateLimit as Rate Limiter
    participant Bloom as Bloom Filter
    participant Postgres as Postgres
    participant Redis as Redis Pub/Sub
    participant InstanceA as Instance A
    participant InstanceB as Instance B
    participant Client as Client

    Backend->>API: POST /events<br/>{channel, payload, targetUserId}
    
    Note over API: 1. Auth: X-Publish-Key
    Note over API: 2. Rate limit: hierarchical Lua
    Note over API: 3. Validate: Zod schema
    Note over API: 4. Seq: Redis INCR
    Note over API: 5. Bloom: dedup check
    
    API->>Postgres: INSERT INTO events<br/>(durable log)
    Postgres-->>API: OK
    
    API->>Redis: PUBLISH user:user1
    API->>Redis: PUBLISH pulse:all
    Redis-->>API: OK
    
    par Instance A receives
        Redis->>InstanceA: message on pulse:all
        InstanceA->>InstanceA: registry.getConnections("user1")
        InstanceA->>Client: WS send(event)
    and Instance B receives
        Redis->>InstanceB: message on pulse:all
        InstanceB->>InstanceB: registry.getConnections("user1")
        InstanceB->>InstanceB: [] → no-op
    end
    
    API-->>Backend: 201 {eventId, channel, createdAt}
```

### Workflow 2: Backend Publishes to Topic Subscribers

```mermaid
sequenceDiagram
    participant Backend as Backend Service
    participant API as Publish API
    participant Postgres as Postgres
    participant Redis as Redis Pub/Sub
    participant InstanceA as Instance A
    participant ClientA as Client A
    participant ClientB as Client B

    Backend->>API: POST /events<br/>{channel: "topic:order:123", payload}
    
    Note over API: No targetUserId — topic event
    
    API->>Postgres: INSERT INTO events
    Postgres-->>API: OK
    
    API->>Redis: PUBLISH topic:order:123
    Redis-->>API: OK
    
    Redis->>InstanceA: message on topic:order:123
    
    InstanceA->>InstanceA: topicSubscribers.get("topic:order:123")
    InstanceA->>InstanceA: Lookup connectionIds in registry
    
    par Delivery to Client A
        InstanceA->>ClientA: event
    and Delivery to Client B
        InstanceA->>ClientB: event
    end
    
    API-->>Backend: 201 {eventId, channel, createdAt}
```

### Workflow 3: User Disconnects and Reconnects with Backfill

```mermaid
sequenceDiagram
    participant Client as Client
    participant Server as Instance A
    participant Redis as Redis
    participant Postgres as Postgres
    participant Backend as Backend Service

    Note over Client: User is connected
    Note over Client: Disconnects (tab close)
    
    Client->>Server: WebSocket close
    Server->>Server: registry.unregister(userId, connId)
    Server->>Redis: DECR presence:{userId} → 0
    Server->>Redis: DEL presence:{userId}
    Server->>Redis: PUBLISH presence:changes {online: false}
    
    Note over Server: 3 events published while offline
    
    loop 3 events while offline
        Backend->>Postgres: INSERT INTO events
        Backend->>Redis: PUBLISH user:user1
        Redis->>Redis: No instance has user1 → no delivery
        Server->>Redis: getConnectionCount("user1") → 0
        Server->>Postgres: INSERT INTO pending_notifications
    end
    
    Note over Client: User reconnects
    Client->>Server: WebSocket open
    Server->>Server: Create new Connection
    Server->>Registry: register(userId, newConn)
    Server->>Redis: setUserOnline(userId)
    
    Client->>Server: {type: "auth", token, lastEventId: "user:user1:0000058625"}
    
    Server->>Postgres: SELECT * FROM events<br/>WHERE event_id > 'user:user1:0000058625'<br/>ORDER BY event_id ASC LIMIT 1000
    
    Postgres-->>Server: 3 missed events
    
    loop For each missed event
        Server->>Client: {type: "backfill", event}
        Note over Server: 10ms delay
    end
    
    Server->>Client: {type: "backfill_complete"}
    
    Note over Client: Now subscribed to live events
    Server->>Redis: SUBSCRIBE user:user1
    
    loop Live events
        Redis->>Server: message on user:user1
        Server->>Client: event delivery
    end
```

### Workflow 4: Presence Tracking

```mermaid
sequenceDiagram
    participant Client as Client
    participant Server as Instance
    participant Registry as Registry
    participant Redis as Redis
    participant External as External System

    Note over Client: First connection
    Client->>Server: WebSocket open + auth
    Server->>Registry: register("user1", conn1)
    Server->>Redis: INCR presence:user1 → 1
    Redis-->>Server: 1 (first connection)
    Server->>Redis: EXPIRE presence:user1, 65s
    Server->>Redis: PUBLISH presence:changes {online: true}
    
    Note over Client: Second tab opens
    Client->>Server: WebSocket open + auth (same user)
    Server->>Registry: register("user1", conn2)
    Server->>Redis: INCR presence:user1 → 2
    Redis-->>Server: 2 (no change event)
    
    Note over Client: First tab closes
    Server->>Registry: unregister("user1", conn1)
    Server->>Redis: DECR presence:user1 → 1
    Note over Redis: count > 0, no change event
    
    Note over Client: Second tab closes
    Server->>Registry: unregister("user1", conn2)
    Server->>Redis: DECR presence:user1 → 0
    Redis-->>Server: 0 or key missing
    Server->>Redis: DEL presence:user1
    Server->>Redis: PUBLISH presence:changes {online: false}
    
    Note over External: Later: query presence
    External->>Server: GET /presence/user1
    Server->>Redis: EXISTS presence:user1
    Redis-->>Server: false
    Server->>Redis: GET presence:user1
    Redis-->>Server: null
    Server-->>External: {userId: "user1", online: false, connectionCount: 0}
```

---

## API Reference

### POST /events

Publish a notification event.

**Auth:** `X-Publish-Key` header or `?key=` query param matching `PUBLISH_API_KEY` env var.

**Request:**

```json
{
  "channel": "user:user1",
  "payload": { "orderId": "ORD-123", "status": "shipped" },
  "targetUserId": "user1"
}
```

**Response (201):**

```json
{
  "eventId": "user:user1:0000000042",
  "channel": "user:user1",
  "createdAt": "2026-07-17T04:50:29.955Z"
}
```

**Topic publish:**

```json
{
  "channel": "topic:order:123",
  "payload": { "status": "delivered" }
}
```

**Rate limit headers:**

```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 99
X-RateLimit-Reset: 1690000000
Retry-After: 45  // only present on 429
```

### GET /presence/:userId

Query user presence.

**Response (200):**

```json
{
  "userId": "user1",
  "online": true,
  "connectionCount": 2
}
```

### GET /health

Health check with dependency verification.

**Response (200):**

```json
{
  "status": "ok",
  "instanceId": "app-1",
  "redis": "ok",
  "postgres": "ok"
}
```

### GET /metrics

Prometheus metrics.

**Response:** Prometheus text format with metrics:

- `ws_connections_active` — gauge
- `ws_connections_total` — counter
- `events_published_total` — counter (by channel)
- `events_delivered_total` — counter (by channel)
- `events_dropped_total` — counter (by reason)
- `event_delivery_latency_seconds` — histogram (by channel)
- `presence_online_users` — gauge
- `fallback_queue_depth` — gauge

### WebSocket Protocol

**Endpoint:** `ws://localhost:3001/ws`

**Auth message (first message):**

```json
{
  "type": "auth",
  "token": "<jwt>",
  "lastEventId": "user:user1:0000000042" // optional, for backfill
}
```

**Server response:**

```json
{
  "type": "connected",
  "connectionId": "conn-1784206867036-xedmluy",
  "instanceId": "app-1"
}
```

**Subscribe:**

```json
{ "type": "subscribe", "channel": "user:user1" }
```

**Unsubscribe:**

```json
{ "type": "unsubscribe", "channel": "user:user1" }
```

**Live event delivery:**

```json
{
  "eventId": "user:user1:0000000042",
  "channel": "user:user1",
  "payload": { "orderId": "ORD-123" },
  "createdAt": "2026-07-17T04:50:29.955Z",
  "targetUserId": "user1"
}
```

**Backfill event:**

```json
{
  "type": "backfill",
  "event": {
    "eventId": "user:user1:0000000041",
    "channel": "user:user1",
    "payload": { "orderId": "ORD-122" },
    "createdAt": "2026-07-17T04:49:55.899Z",
    "targetUserId": "user1"
  }
}
```

**Backpressure signal:**

```json
{ "type": "throttle" }
{ "type": "buffer_full" }
```

**Backfill complete:**

```json
{
  "type": "backfill_complete",
  "lastEventId": "user:user1:0000000042"
}
```

---

## Message Protocols

### Client → Server Messages

| Type          | Direction       | Fields                                             | Purpose                                      |
| ------------- | --------------- | -------------------------------------------------- | -------------------------------------------- |
| `auth`        | Client → Server | `token` (string), `lastEventId` (string, optional) | Authenticate and optionally request backfill |
| `subscribe`   | Client → Server | `channel` (string)                                 | Subscribe to user or topic channel           |
| `unsubscribe` | Client → Server | `channel` (string)                                 | Unsubscribe from channel                     |
| `ack`         | Server → Client | `echo` (any)                                       | Echoes back non-subscribe messages           |

### Server → Client Messages

| Type                | Direction       | Fields                       | Purpose               |
| ------------------- | --------------- | ---------------------------- | --------------------- |
| `connected`         | Server → Client | `connectionId`, `instanceId` | Auth successful       |
| `subscribed`        | Server → Client | `channel`                    | Subscribe confirmed   |
| `unsubscribed`      | Server → Client | `channel`                    | Unsubscribe confirmed |
| `error`             | Server → Client | `message`                    | Error notification    |
| `backfill`          | Server → Client | `event` (Event object)       | Replayed missed event |
| `backfill_complete` | Server → Client | `lastEventId`                | Backfill finished     |
| `backfill_error`    | Server → Client | `message`                    | Backfill failed       |
| `throttle`          | Server → Client | —                            | Slow down             |
| `buffer_full`       | Server → Client | —                            | Buffer full, dropping  |

### Internal Events (Redis Pub/Sub)

| Channel            | Publisher        | Subscriber    | Payload                               |
| ------------------ | ---------------- | ------------- | ------------------------------------- |
| `user:{userId}`    | Publish API      | All instances | Full Event JSON                       |
| `topic:{name}`     | Publish API      | All instances | Full Event JSON                       |
| `pulse:all`        | Publish API      | All instances | Full Event JSON                       |
| `presence:changes` | Presence service | All instances | `{ type, userId, online, timestamp }` |

---

## Key Algorithms

### Event ID Generation

```
eventId = channel + ":" + seq.toString().padStart(10, '0')
Example: "user:user1:0000000042"
```

- Monotonic per channel (Redis INCR)
- Lexicographically sortable
- Bounded backfill uses string comparison `event_id > lastEventId`

### Hierarchical Rate Limiting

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

Single Lua script ensures all three limits are checked atomically.

### Presence TTL

```
setUserOnline:
  key = presence:{userId}
  count = INCR key
  EXPIRE key, heartbeatTimeoutMs/1000 + 5
  IF count == 1: publish presence:changes { online: true }

setUserOffline:
  key = presence:{userId}
  count = DECR key
  IF count <= 0:
    DEL key
    publish presence:changes { online: false }
```

TTL handles killed processes / network partitions gracefully.

### Backpressure Buffer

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

### Ordering Race: Redis INCR vs Postgres INSERT

```
┌─────────────────────────────────────────────────────────────────────┐
│  Concurrent publishes to same channel (e.g., user:user1)           │
└─────────────────────────────────────────────────────────────────────┘

  Publisher A                    Publisher B
       │                               │
       ▼                               ▼
  Redis INCR                       Redis INCR
  events:seq:user:user1            events:seq:user:user1
  → seq = 42                       → seq = 43
       │                               │
       ▼                               ▼
  createEvent(... seq=42)          createEvent(... seq=43)
  eventId = "user:user1:0000000042"  eventId = "user:user1:0000000043"
       │                               │
       ▼                               ▼
  Postgres INSERT                  Postgres INSERT
  (network delay)                  (network delay)
       │                               │
       ▼                               ▼
  INSERT ... event_id='...42'      INSERT ... event_id='...43'
  committed                       committed
       │                               │
       ▼                               ▼
  Redis PUBLISH                    Redis PUBLISH
  (user:user1, pulse:all)          (user:user1, pulse:all)

```

**Current guarantee:** Redis INCR is atomic, so seq values are strictly monotonic. However, Postgres INSERT is NOT atomic with respect to Redis INCR — under high concurrency, it's possible for event N+1 to commit to Postgres before event N if network timing differs.

**Impact on backfill:**
- Client disconnects with `lastEventId = "user:user1:0000000042"`
- Backfill queries: `WHERE event_id > '...42' ORDER BY event_id ASC`
- If event 43 committed before event 42 in Postgres, both are returned in order
- If event 42 never committed (rare), client misses it — but can retry with earlier `lastEventId`

**Mitigation:**
- In practice, Redis INCR and Postgres INSERT happen in the same async function call, so race window is microseconds
- Backfill query uses `ORDER BY event_id ASC` which returns events in sequence order regardless of commit order
- For strict ordering guarantees, a transactional outbox pattern or single-writer sequencer per channel would be needed

**Interview talking point:** "I identified this race during review. The current implementation is safe for at-least-once delivery because clients can always retry backfill with an earlier cursor. For strict exactly-once ordering, I'd implement a transactional outbox or single-writer sequencer."

---

## Failure Modes & Guarantees

| Failure Mode                       | Behavior                                               | Guarantee                                                             |
| ---------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| Client disconnects during backfill | Remaining events lost for that client                  | At-least-once delivery; client can retry with earlier `lastEventId`   |
| Redis pub/sub message lost         | Rare; Redis pub/sub is fire-and-forget                 | Postgres durable log allows replay on reconnect                       |
| Postgres write fails               | Publish API returns 500, event not published           | No silent drops; caller knows publish failed                          |
| Instance crashes                   | Connections dropped, heartbeat timeout cleans registry | Presence goes offline after TTL; clients reconnect to other instances |
| Slow client                        | Buffer fills, oldest events dropped                    | Other clients unaffected; `events_dropped` metric increments          |
| Duplicate event IDs                | Client-side dedup by `eventId`                         | Idempotent processing                                                 |
| Redis unavailable                  | Circuit breaker opens, publish fails fast              | Degraded mode: local delivery only, fallback enqueued                 |

---

## Environment Variables

| Variable                  | Required | Default                  | Purpose                                     |
| ------------------------- | -------- | ------------------------ | ------------------------------------------- |
| `PORT`                    | No       | `3001`                   | HTTP/WebSocket server port                  |
| `INSTANCE_ID`             | No       | Auto-generated           | Unique instance identifier                  |
| `REDIS_URL`               | No       | `redis://localhost:6379` | Redis connection string                     |
| `REDIS_CLUSTER_URLS`      | No       | —                        | Comma-separated Redis cluster nodes         |
| `REDIS_CLUSTER_PASSWORD`  | No       | —                        | Redis cluster password                      |
| `REDIS_TLS_ENABLED`       | No       | `false`                  | Enable TLS for Redis connections            |
| `REDIS_TLS_CA`            | No       | —                        | Redis TLS CA certificate (PEM)              |
| `REDIS_TLS_CERT`          | No       | —                        | Redis TLS client certificate (PEM)          |
| `REDIS_TLS_KEY`           | No       | —                        | Redis TLS client key (PEM)                  |
| `POSTGRES_URL`            | **Yes**  | —                        | Postgres connection string                  |
| `POSTGRES_READ_URL`       | No       | —                        | Postgres read replica connection string     |
| `POSTGRES_TLS_ENABLED`    | No       | `false`                  | Enable SSL for PostgreSQL connections       |
| `JWT_SECRET`              | **Yes**  | —                        | JWT verification secret                     |
| `PUBLISH_API_KEY`         | No       | —                        | API key for `/events` endpoint              |
| `ADMIN_API_KEY`           | No       | —                        | API key for `/admin/*` endpoints            |
| `EVENT_SIGNING_ENABLED`   | No       | `false`                  | Enable HMAC event signing                   |
| `EVENT_SIGNING_SECRET`    | No       | —                        | HMAC secret for event signing               |
| `SCHEMA_REGISTRY_ENABLED` | No       | `false`                  | Enable per-channel Zod schema validation    |
| `JWT_REVOCATION_ENABLED`  | No       | `false`                  | Enable Redis-backed JWT revocation list     |
| `BLOOM_FILTER_ENABLED`    | No       | `false`                  | Enable Redis Bloom filter for dedup         |
| `OTEL_ENABLED`            | No       | `false`                  | Enable OpenTelemetry distributed tracing    |
| `HEARTBEAT_INTERVAL_MS`   | No       | `30000`                  | Heartbeat ping interval                     |
| `HEARTBEAT_TIMEOUT_MS`    | No       | `60000`                  | Timeout for missing pong                    |
| `BACKFILL_MAX_EVENTS`     | No       | `1000`                   | Max events to backfill on reconnect         |
| `BUFFER_LIMIT`            | No       | `100`                    | Max outbound buffer per connection          |
| `SKIP_WS_AUTH`            | No       | `false`                  | Bypass JWT auth for load testing            |

---

## Deployment Topology

```mermaid
graph TB
    subgraph "Clients"
        Client1["Client 1<br/>(Browser/Mobile)"]
        Client2["Client 2<br/>(Browser/Mobile)"]
        Client3["Client 3<br/>(Browser/Mobile)"]
    end
    
    subgraph "Load Balancer (optional)"
        LB["NGINX / ALB"]
    end
    
    subgraph "Pulse Instances"
        InstanceA["Instance A<br/>Port 3001"]
        InstanceB["Instance B<br/>Port 3002"]
        InstanceC["Instance C<br/>Port 3003"]
    end
    
    subgraph "Data Stores"
        Redis["Redis<br/>Pub/Sub + Presence + Bloom + Consensus"]
        Postgres["Postgres<br/>Event Log + Fallback + Audit + Read Replica"]
        Prometheus["Prometheus + Grafana"]
    end
    
    subgraph "External Publishers"
        OrderService["Order Service"]
        PaymentService["Payment Service"]
        AdminPanel["Admin Panel"]
    end
    
    Client1 -->|WebSocket| LB
    Client2 -->|WebSocket| LB
    Client3 -->|WebSocket| LB
    
    LB --> InstanceA
    LB --> InstanceB
    LB --> InstanceC
    
    OrderService -->|POST /events| InstanceA
    PaymentService -->|POST /events| InstanceB
    AdminPanel -->|POST /events| InstanceC
    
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

---

## Glossary

| Term            | Definition                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------- |
| **Event**       | A notification payload with `eventId`, `channel`, `payload`, `createdAt`, optional `targetUserId` |
| **Channel**     | Routing key: `user:{userId}` for direct messages, `topic:{name}` for topic broadcasts             |
| **Instance**    | A single server process with its own in-memory connection registry                                |
| **Registry**    | In-memory `Map<userId, Set<Connection>>` tracking all active connections                          |
| **Backfill**    | Replaying missed events from Postgres when a client reconnects                                    |
| **Fallback**    | Storing events for offline users in `pending_notifications` table                                 |
| **Presence**    | Redis-backed online/offline state with TTL-based expiration                                       |
| **Fan-out**     | Distributing an event to all interested connections across instances                              |
| **Event ID**    | Monotonically increasing ID per channel, format: `channel:000000000N`                             |
| **Topic**       | Named subscription channel (e.g., `order:123`, `payment:alerts`)                                  |
| **Target User** | Specific user ID for direct notification delivery                                                 |
