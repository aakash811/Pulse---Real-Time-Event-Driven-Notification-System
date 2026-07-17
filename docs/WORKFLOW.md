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
            Redis["Redis<br/>Pub/Sub + Presence"]
            Postgres["Postgres<br/>Event Log + Fallback"]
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
    participant Postgres as Postgres
    participant Redis as Redis Pub/Sub
    participant InstanceA as Instance A
    participant InstanceB as Instance B
    participant Client as Client

    Backend->>API: POST /events<br/>{channel, payload, targetUserId}
    
    Note over API: 1. Auth: X-Publish-Key
    Note over API: 2. Validate: Zod schema
    Note over API: 3. Seq: Redis INCR
    Note over API: 4. Create eventId: channel:seq
    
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
    
    Server->>Server: verifyJwt(token)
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
    participant Postgres as Postgres
    participant Redis as Redis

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
    participant Redis as Redis

    ClientA->>Server: {type: "subscribe", channel: "topic:order:123"}
    Server->>TopicSub: addTopicSubscription(connA1, "topic:order:123")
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
| `src/config/logger.ts` | Pino logger factory. Creates child loggers with module bindings.                                                       |

### WebSocket Layer

| File                     | Purpose                                                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `src/ws/server.ts`       | WS server bootstrap. Handles upgrade, auth flow, message routing, heartbeat setup, topic subscribe/unsubscribe.                           |
| `src/ws/connection.ts`   | Per-connection state: `connectionId`, `userId`, `socket`, `outboundBuffer`, `channelSubscriptions`, heartbeat timers.                     |
| `src/ws/registry.ts`     | In-memory `Map<userId, Set<Connection>>`. Tracks all connections per user. Calls `setUserOnline`/`setUserOffline` on register/unregister. |
| `src/ws/heartbeat.ts`    | Global stale-connection scanner. Runs every `heartbeatIntervalMs`, closes connections where `now - lastPongAt > timeoutMs`.               |
| `src/ws/backpressure.ts` | Helper functions `handleBackpressure` and `flushBuffer`. `Connection.send()` also enforces `bufferLimit` directly.                        |

### Fan-Out Layer

| File                       | Purpose                                                                                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/fanout/channels.ts`   | Channel naming conventions: `user:{userId}`, `topic:{name}`, `events:seq:{channel}`, `presence:{userId}`. Also exports the shared `redis` client.                |
| `src/fanout/publisher.ts`  | Publishes events to Redis. `publishEvent` sends to `user:{userId}` + `pulse:all`. `getNextEventSeq` gets monotonic seq from Redis.                               |
| `src/fanout/subscriber.ts` | Subscribes to Redis channels. Routes `pulse:all` messages to user connections. Routes `topic:*` messages to topic subscribers. Maintains `topicSubscribers` map. |

### Event / Backfill Layer

| File                        | Purpose                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/events/event.model.ts` | `generateEventId(channel, seq)` and `createEvent(channel, payload, targetUserId, seq)`. Event IDs are `channel:000000000N`.           |
| `src/events/event.store.ts` | Postgres-backed event log. `insertEvent`, `getEventsSince(channel, lastEventId, limit)`, `rowToEvent` mapper.                         |
| `src/events/backfill.ts`    | `backfillEvents(connection, channel, lastEventId)`. Queries Postgres, sends missed events with small delay, then `backfill_complete`. |

### Presence Layer

| File                               | Purpose                                                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/presence/presence.service.ts` | Redis presence: `setUserOnline` (INCR + EXPIRE), `setUserOffline` (DECR + DEL), `isUserOnline`, `getConnectionCount`. Publishes `presence:changes` events. |
| `src/presence/presence.api.ts`     | Express route `GET /presence/:userId` → returns `{ userId, online, connectionCount }`.                                                                     |

### Fallback Layer

| File                                  | Purpose                                                                                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/fallback/fallback.queue.ts`      | Postgres `pending_notifications` table. `initFallbackQueue` creates table, `enqueueFallback` inserts pending event. |
| `src/fallback/channels/email.stub.ts` | Stub fallback channel. Logs `[email-stub] Would send email to user {userId}`.                                       |

### API Layer

| File                        | Purpose                                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/api/publish.route.ts`  | `POST /events` with API key auth. Validates payload, assigns seq, persists, publishes, checks presence for fallback. |
| `src/api/presence.route.ts` | `GET /presence/:userId` — delegates to presence service.                                                             |

### Metrics Layer

| File                        | Purpose                                                                                                                                                                                                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/metrics/prometheus.ts` | `prom-client` metrics: `ws_connections_active`, `events_published_total`, `events_delivered_total`, `events_dropped_total`, `event_delivery_latency_seconds`, `presence_online_users`, `fallback_queue_depth`. Mounts `/metrics` on Express. |

### Auth Layer

| File                         | Purpose                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/auth/jwt.middleware.ts` | `verifyJwt(token)` — verifies HS256 JWT against `JWT_SECRET`, returns `{ userId }`. No issuance. |

### Entrypoint

| File           | Purpose                                                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts` | Bootstrap: load config, create Express + WS server, init subsystems (Postgres, Redis), start heartbeat, register shutdown handlers. |

---

## Step-by-Step Workflows

### Workflow 1: Backend Publishes Notification to Online User

```mermaid
sequenceDiagram
    participant Backend as Backend Service
    participant API as Publish API
    participant Postgres as Postgres
    participant Redis as Redis Pub/Sub
    participant InstanceA as Instance A
    participant InstanceB as Instance B
    participant Client as Client

    Backend->>API: POST /events<br/>{channel, payload, targetUserId}
    
    Note over API: 1. Auth: X-Publish-Key
    Note over API: 2. Validate: Zod schema
    Note over API: 3. Seq: Redis INCR
    Note over API: 4. Create eventId: channel:seq
    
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

Health check.

**Response (200):**

```json
{
  "status": "ok",
  "instanceId": "app-1"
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

### Backpressure Policy

```
Connection.send(event):
  IF socket.readyState !== OPEN:
    IF outboundBuffer.length >= BUFFER_LIMIT:
      shift() oldest event
      increment events_dropped metric
    push event to outboundBuffer
    return false
  ELSE:
    socket.send(JSON.stringify(event))
    return true

Policy: Drop oldest when buffer full.
Rationale: Prefer stale data over blocking live delivery.
```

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
- Current design uses Postgres `created_at` timestamp as secondary sort
- In practice, Redis INCR and Postgres INSERT happen in the same async function call, so race window is microseconds
- For strict ordering guarantees, a single-writer pattern (one publish handler per channel) or transactional outbox pattern would be needed

**Interview talking point:** "I identified this race during review. The current implementation is safe for at-least-once delivery because clients can always retry backfill with an earlier cursor. For strict exactly-once ordering, I'd implement a transactional outbox or single-writer sequencer."
```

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

---

## Environment Variables

| Variable                | Required | Default                  | Purpose                             |
| ----------------------- | -------- | ------------------------ | ----------------------------------- |
| `PORT`                  | No       | `3001`                   | HTTP/WebSocket server port          |
| `REDIS_URL`             | No       | `redis://localhost:6379` | Redis connection string             |
| `POSTGRES_URL`          | **Yes**  | —                        | Postgres connection string          |
| `JWT_SECRET`            | **Yes**  | —                        | JWT verification secret             |
| `PUBLISH_API_KEY`       | No       | —                        | API key for `/events` endpoint      |
| `INSTANCE_ID`           | No       | Auto-generated           | Unique instance identifier          |
| `HEARTBEAT_INTERVAL_MS` | No       | `30000`                  | Heartbeat ping interval             |
| `HEARTBEAT_TIMEOUT_MS`  | No       | `60000`                  | Timeout for missing pong            |
| `BACKFILL_MAX_EVENTS`   | No       | `1000`                   | Max events to backfill on reconnect |
| `BUFFER_LIMIT`          | No       | `100`                    | Max outbound buffer per connection  |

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
        Redis["Redis<br/>Pub/Sub + Presence"]
        Postgres["Postgres<br/>Event Log + Fallback"]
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
