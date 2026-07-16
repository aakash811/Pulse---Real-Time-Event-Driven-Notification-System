# architecture.md — Pulse

## 1. High-Level Architecture

```
                         ┌──────────────────────────┐
   Publisher services ──▶│   Publish API (HTTP)      │
   (any backend)         │   POST /events            │
                         └────────────┬──────────────┘
                                      │
                                      ▼
                         ┌──────────────────────────┐
                         │  Redis Pub/Sub (fan-out)  │◀────────────────┐
                         │  channel: events:{type}   │                 │
                         └────────────┬──────────────┘                 │
                    ┌─────────────────┼─────────────────┐              │
                    ▼                 ▼                 ▼              │
          ┌──────────────┐  ┌──────────────┐  ┌──────────────┐         │
          │ Instance A    │  │ Instance B    │  │ Instance C    │        │
          │ WS Server     │  │ WS Server     │  │ WS Server     │       │
          │               │  │               │  │               │       │
          │ Connection    │  │ Connection    │  │ Connection    │       │
          │ Registry      │  │ Registry      │  │ Registry      │       │
          │ (in-memory)   │  │ (in-memory)   │  │ (in-memory)   │       │
          └──────┬────────┘  └──────┬────────┘  └──────┬────────┘      │
                 │                  │                   │              │
                 ▼                  ▼                   ▼              │
            Client(s)          Client(s)            Client(s)          │
                                                                        │
   Presence state (who's online, which instance) ───────────────────▶ Redis
   Event log (per-channel, ordered, TTL/bounded) ────────────────────▶ Postgres
   Fallback queue (zero-connection users) ─────────────────────────▶ Postgres/table
```

**Core principle:** no server instance needs to know about any other instance directly. Redis pub/sub is the only cross-instance coordination point. Each instance only needs to know "which of _my own_ connections care about this event" — that's what makes it horizontally scalable.

## 2. Request/Event Flow

### 2.1 Connect flow

1. Client opens WebSocket connection with JWT in query param or first message
2. Server verifies JWT, resolves user ID
3. Server registers connection in local in-memory registry: `userId → Set<connectionId>`
4. Server updates presence in Redis: `presence:{userId}` incremented, TTL refreshed
5. Server subscribes the connection to relevant Redis channels (user's personal channel + any topic channels the client requests)
6. Client optionally sends `lastEventId` per channel → server triggers backfill from Postgres event log

### 2.2 Publish flow

1. Publisher service calls `POST /events` with `{channel, payload, targetUserId?}`
2. Publish API assigns a monotonic event ID (per channel) and persists the event to Postgres (durable log, bounded retention)
3. Publish API publishes the event to the relevant Redis pub/sub channel
4. **Every instance** subscribed to that Redis channel receives it
5. Each instance checks its **local** connection registry: does it hold any connections for the target user/channel?
   - If yes → push over WebSocket to those connections (respecting per-connection backpressure buffer)
   - If no → ignore, no-op (cheap check, no cross-instance calls needed)
6. If presence check shows zero connections _anywhere_ for the target user, publish API instead writes to the fallback queue table

### 2.3 Disconnect / reconnect flow

1. On disconnect (clean or timeout via missed heartbeats), server removes connection from local registry, decrements Redis presence counter
2. If presence count hits zero, mark user offline (with a short grace period/debounce to avoid flapping on quick reconnects)
3. On reconnect, client resumes with last-known event ID per channel → backfill from Postgres, then resubscribes live

## 3. Folder & File Structure

```
pulse/
├── src/
│   ├── ws/
│   │   ├── server.ts              # WS server bootstrap, upgrade handling
│   │   ├── connection.ts          # Connection class: id, userId, socket, outbound buffer
│   │   ├── registry.ts            # In-memory connection registry (userId -> connections)
│   │   ├── heartbeat.ts           # Ping/pong, stale connection cleanup
│   │   └── backpressure.ts        # Bounded outbound buffer + drop policy
│   │
│   ├── fanout/
│   │   ├── publisher.ts           # Publishes events to Redis
│   │   ├── subscriber.ts          # Subscribes to Redis channels, routes to local registry
│   │   └── channels.ts            # Channel naming conventions, topic vs user-channel logic
│   │
│   ├── events/
│   │   ├── event.model.ts         # Event shape, ID generation (per-channel monotonic)
│   │   ├── event.store.ts         # Postgres-backed event log (write + bounded backfill read)
│   │   └── backfill.ts            # Reconnect backfill logic
│   │
│   ├── presence/
│   │   ├── presence.service.ts    # Redis-backed online/offline + connection count
│   │   └── presence.api.ts        # Internal API to query presence
│   │
│   ├── fallback/
│   │   ├── fallback.queue.ts      # Zero-connection event handling
│   │   └── channels/
│   │       └── email.stub.ts      # Stub fallback channel implementation
│   │
│   ├── api/
│   │   ├── publish.route.ts       # POST /events (public-facing internal API)
│   │   ├── presence.route.ts      # GET /presence/:userId
│   │   └── admin.route.ts         # Debug endpoint: live connection map (nice-to-have)
│   │
│   ├── auth/
│   │   └── jwt.middleware.ts      # Connection-time JWT verification
│   │
│   ├── metrics/
│   │   └── prometheus.ts          # prom-client setup: connections, events/sec, latency, drops
│   │
│   ├── config/
│   │   └── index.ts               # Env-driven config (Redis URL, Postgres URL, buffer limits, etc.)
│   │
│   └── index.ts                   # App entrypoint
│
├── test/
│   ├── unit/                      # registry, backpressure, backfill logic in isolation
│   └── integration/                # multi-instance fan-out tests (spin up 2 instances + Redis)
│
├── load-test/
│   └── k6/                        # connection-scale test, publish-throughput test, chaos test
│
├── docker-compose.yml             # gateway instance(s), Redis, Postgres, Prometheus, Grafana
├── Dockerfile
└── docs/
    ├── PRD.md
    ├── architecture.md
    ├── rules.md
    ├── phases.md
    └── design.md
```

## 4. Tech Stack

| Layer             | Choice                                                                            | Why                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language          | TypeScript / Node.js                                                              | Consistency with your other backend projects, strong async I/O fit for WS workloads                                                                                                                     |
| WebSocket library | `ws` (raw)                                                                        | Avoid `socket.io` — it hides the exact mechanics (rooms, adapters) you're trying to prove you understand. Raw `ws` forces you to build the registry/fan-out yourself, which is the point of the project |
| Fan-out / pub-sub | Redis (`ioredis`)                                                                 | Simple, well-understood pub/sub primitive; also reused for presence state (TTL-based keys)                                                                                                              |
| Durable event log | PostgreSQL                                                                        | Ordered, queryable, bounded-retention log for backfill; also home for the fallback queue table                                                                                                          |
| Metrics           | `prom-client` + Prometheus + Grafana                                              | Same observability stack as your gateway project — reuse the pattern, don't reinvent                                                                                                                    |
| Load testing      | k6 (with a WebSocket-capable script, `xk6-websockets` if needed)                  | Consistency with QueueFlow/Gateway load-testing approach                                                                                                                                                |
| Auth              | `jsonwebtoken` for verification only (issuance can be stubbed/mocked)             | Keep auth scope small — this project isn't about building an auth server                                                                                                                                |
| Containerization  | Docker Compose, multi-instance (at least 2 WS server replicas + Redis + Postgres) | Needed to actually prove NFR1 (horizontal scaling) — can't demo cross-instance fan-out with just one instance                                                                                           |

## 5. Why raw `ws` over `socket.io`, explicitly

This is worth writing into your README verbatim-ish: `socket.io` bundles rooms, adapters, and reconnection logic that would otherwise _be_ the project. Using it would mean demoing a library's design instead of your own. Raw `ws` + hand-built registry/fan-out is slower to build but is the actual thing an interviewer wants to hear you explain.
