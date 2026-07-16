# Pulse — Real-Time Event-Driven Notification Service

## Architecture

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

- `POST /events` — Publish an event
- `GET /presence/:userId` — Query presence
- `ws://localhost:3001/ws?token=<jwt>` — WebSocket connection

## Metrics

- `GET /metrics` — Prometheus metrics endpoint (configurable via `METRICS_PORT`)

## Testing

```bash
npm test
```

## Environment Variables

| Variable                 | Default                          | Description                                        |
| ------------------------ | -------------------------------- | -------------------------------------------------- |
| `PORT`                   | `3001`                           | HTTP/WebSocket server port                         |
| `REDIS_URL`              | `redis://localhost:6379`         | Redis connection string                            |
| `POSTGRES_URL`           | `postgres://postgres:postgres@localhost:5432/pulse` | Postgres connection string                    |
| `JWT_SECRET`             | `dev-secret-change-in-production` | JWT verification secret                            |
| `INSTANCE_ID`            | auto-generated                   | Unique instance identifier                         |
| `HEARTBEAT_INTERVAL_MS`  | `30000`                          | Heartbeat ping interval                            |
| `HEARTBEAT_TIMEOUT_MS`   | `60000`                          | Timeout for missing pong                           |
| `BACKFILL_MAX_EVENTS`    | `1000`                           | Max events to backfill on reconnect                |
| `BACKFILL_MAX_AGE_MS`    | `86400000`                       | Max age for backfill window (24h)                  |
| `BUFFER_LIMIT`           | `100`                            | Max outbound buffer per connection                 |
| `PRESENCE_DEBOUNCE_MS`   | `5000`                           | Debounce before marking user offline               |
| `METRICS_PORT`           | `9090`                           | Prometheus metrics endpoint port                   |
| `LOG_LEVEL`              | `info`                           | Logging level                                      |
