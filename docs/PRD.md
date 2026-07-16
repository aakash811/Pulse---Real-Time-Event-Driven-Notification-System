# Pulse — Real-Time Event-Driven Notification System

## 1. Problem Statement

Most "notification systems" fresher/portfolio projects are secretly job queues with a WebSocket bolted on — they prove message delivery, not connection management. The actual hard problem in real-time notifications is different: **how do you route an event to a specific user's live connection, wherever that connection happens to be, across multiple server instances, while handling slow consumers, disconnects, and reconnects gracefully?**

That's a distributed, stateful-connection problem — a different shape than the stateless request/response and discrete-job problems already covered by your other projects (API Gateway, GitReview, SkillSync). Pulse is built specifically to prove that different shape.

**Goal:** Build a horizontally-scalable real-time notification service that manages persistent WebSocket connections, tracks presence, fans events out across server instances, handles slow/offline clients correctly, and falls back to other channels when a user isn't reachable live.

---

## 2. Requirements

### 2.1 Functional Requirements

| ID   | Requirement                                                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR1  | Clients connect via WebSocket and authenticate (JWT) on connect                                                                                                |
| FR2  | A user may have multiple simultaneous connections (multiple tabs/devices); the system tracks all of them                                                       |
| FR3  | System exposes an internal "publish event" API — any backend service can POST an event for a target user/channel                                               |
| FR4  | Events are delivered to all of a user's currently-connected sessions, regardless of which server instance holds the connection                                 |
| FR5  | Each event has a unique, monotonically ordered ID per channel, so clients can detect gaps/duplicates                                                           |
| FR6  | On reconnect, a client can request "replay since event X" and receive missed events (bounded backfill window, not infinite history)                            |
| FR7  | If a user has zero active connections, the event is queued for fallback delivery (e.g. push notification or email) after a configurable delay                  |
| FR8  | System tracks presence per user (online/offline, connection count) and exposes it via an internal API and to relevant subscribers (e.g. "is my friend online") |
| FR9  | Clients can subscribe to specific channels/topics (not just user-scoped events) — e.g. `order:123:updates`                                                     |
| FR10 | Server sends periodic heartbeat/ping; disconnects and cleans up state for unresponsive clients                                                                 |

### 2.2 Non-Functional Requirements

| ID   | Requirement                                                                                                                                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR1 | **Horizontal scalability**: adding a second server instance must not break delivery — an event published while a user is connected to instance B must reach them even if published from instance A |
| NFR2 | **Backpressure handling**: a slow-reading client must not block delivery to other clients on the same instance, and must not cause unbounded memory growth server-side                             |
| NFR3 | **Delivery semantics**: at-least-once delivery with client-side dedup via event ID; no silent drops under normal operation                                                                         |
| NFR4 | **Graceful degradation**: if the fan-out layer (Redis) is briefly unavailable, same-instance delivery should still work; document exactly what breaks and what doesn't                             |
| NFR5 | **Connection scale target**: sustain a documented number of concurrent idle connections per instance (measure your real ceiling, don't guess a number) with acceptable memory/CPU                  |
| NFR6 | **Observability**: real-time visibility into active connections, events/sec, delivery latency, and per-instance load                                                                               |
| NFR7 | **Reconnect correctness**: a client that disconnects for N seconds and reconnects must end up in a consistent state with no duplicate or missing events within the backfill window                 |

### 2.3 Explicit Non-Goals (v1)

- Native mobile push (APNs/FCM) — stub this behind an interface, don't build real push infra
- Guaranteed infinite-history replay — backfill window is bounded (e.g. last 1000 events or 24h, whichever first)
- Multi-region deployment
- End-to-end encryption of message payloads

---

## 3. Features (Prioritized)

### Must-Have (v1)

1. WebSocket connection lifecycle: connect, authenticate, heartbeat, graceful disconnect
2. Multi-connection-per-user tracking (connection registry)
3. Cross-instance fan-out via Redis pub/sub — event published on any instance reaches the right connections anywhere
4. Ordered, ID-tagged events per channel with bounded replay/backfill on reconnect
5. Presence tracking (online/offline + connection count per user)
6. Channel-based subscriptions (user channels + arbitrary topic channels)
7. Backpressure handling per connection (bounded per-client outbound buffer, drop policy when exceeded — document the policy, don't silently swallow it)
8. Fallback delivery hook when user has zero connections (interface + one real implementation, e.g. write-to-DB "pending notification" + a stub email sender)
9. Metrics: active connections, events/sec, delivery latency, per-instance connection count, dropped-event count

### Nice-to-Have

10. Typing-indicator-style ephemeral events (no persistence/ordering needed) to show you can distinguish ephemeral vs durable event types
11. Admin/debug endpoint showing live connection map and presence state
12. Rate limiting on the publish API (reuse your gateway's rate limiter pattern here — don't rebuild it, just note the reuse)

### Explicitly Skip

- Don't build a circuit breaker as a headline feature here — you already own that concept from the gateway
- Don't rebuild a generic message broker — Redis pub/sub is sufficient plumbing; the fan-out _logic_ is the interesting part, not the broker choice
- Don't build a UI beyond a minimal test harness (see design.md)

---

## 4. Success Criteria

- Two server instances running simultaneously; event published via instance A's API is verifiably delivered to a client connected to instance B
- Documented, measured connection ceiling per instance with resource usage at that ceiling
- A recorded/reproducible test proving reconnect + backfill works correctly (no dupes, no gaps, within the bounded window)
- A recorded test showing a deliberately slow-reading client does not degrade delivery to other clients
- Real load test numbers: concurrent connections sustained, events/sec fanned out, delivery latency P50/P95

## 5. Resume Bullet Targets (fill in with real numbers)

- "Built a horizontally-scalable real-time notification service supporting N concurrent WebSocket connections per instance, using Redis pub/sub to fan out events across instances with P95 delivery latency of X ms."
- "Designed a bounded backfill/replay protocol for reconnecting clients, guaranteeing at-least-once delivery with client-side dedup and zero gaps within a [N-event/24h] window."
- "Implemented per-connection backpressure handling with a bounded outbound buffer and documented drop policy, preventing one slow client from degrading delivery to others — verified via chaos testing with an artificially throttled client."
