# phases.md — Pulse Build Plan

Roughly 4-5 weeks at a steady pace. Each phase ends with something demoable — don't move on until the previous phase's demo actually works, chaos testing especially punishes skipped verification.

---

## Phase 0 — Setup (Day 1-2)

- [ ] Repo scaffold, TypeScript config, `ws` server bootstrap
- [ ] Docker Compose: 2 app instances behind a simple load balancer (NGINX or even just running on 2 ports locally to start), Redis, Postgres, Prometheus, Grafana
- [ ] Basic health check endpoint per instance
- [ ] Minimal plain HTML/JS test client (just enough to open a WS connection and log received messages)

**Demo checkpoint:** two instances running, a browser tab can connect to either one and see "connected" logged.

---

## Phase 1 — Connection Lifecycle (Week 1)

- [ ] JWT verification on WS connect/upgrade
- [ ] Connection registry (in-memory, `userId → Set<connectionId>`), supporting multiple connections per user
- [ ] Heartbeat/ping-pong with stale connection cleanup on timeout
- [ ] Clean disconnect handling (both client-initiated close and abrupt drop)
- [ ] Structured logging for connect/disconnect events with connectionId

**Demo checkpoint:** open 3 tabs as the same user, confirm all 3 show up in the registry; close one abruptly (kill network), confirm it's cleaned up after the heartbeat timeout, not left as a ghost connection.

---

## Phase 2 — Fan-Out Across Instances (Week 1-2)

_This is the core of the project — don't rush it._

- [ ] `POST /events` publish API: validates payload, assigns per-channel monotonic event ID
- [ ] Redis pub/sub integration: publish on event creation, subscribe on each instance
- [ ] Local delivery logic: each instance checks its own registry on receiving a pub/sub message, delivers only to connections it actually holds
- [ ] Verify: connect Client X to Instance A, publish an event targeting Client X via Instance B's API, confirm delivery

**Demo checkpoint (the money demo):** publish an event through Instance B's HTTP API for a user connected only to Instance A, and show it arriving in that user's browser tab. Screenshot/record this — it's your core resume claim (NFR1) and you want proof, not just a memory of it working once.

---

## Phase 3 — Durable Event Log & Backfill (Week 2)

- [ ] Postgres schema: events table (channel, event_id, payload, created_at), indexed for backfill queries
- [ ] Write-through: every published event persisted before/alongside pub/sub publish
- [ ] Backfill endpoint/protocol: client sends `lastEventId` per channel on connect, server queries Postgres for anything after that ID (bounded window), replays before switching to live delivery
- [ ] Handle the ordering edge case: events arriving live _while_ backfill is still being read — don't drop or duplicate across the handoff

**Demo checkpoint:** disconnect a client, publish 5 events while it's offline, reconnect — confirm exactly those 5 arrive once each, in order, before live delivery resumes.

---

## Phase 4 — Presence (Week 2-3)

- [ ] Redis-backed presence state: per-user connection count with TTL, refreshed on heartbeat
- [ ] Online/offline transitions with a short debounce (avoid flapping on quick reconnects)
- [ ] Presence query API (`GET /presence/:userId`)
- [ ] (Optional) presence-change events published to interested subscribers

**Demo checkpoint:** show presence flipping to "offline" within the expected debounce window after killing a client, and back to "online" on reconnect.

---

## Phase 5 — Backpressure & Fallback (Week 3)

- [ ] Bounded outbound buffer per connection with a documented, implemented drop policy
- [ ] Artificial slow-client test harness (delay reads deliberately) to prove other clients aren't affected
- [ ] Fallback queue: when publish targets a user with zero active connections, write to a `pending_notifications` table instead
- [ ] Stub fallback channel (e.g. logs "would send email" — the point is the _routing decision_, not a real email integration)

**Demo checkpoint:** one deliberately slow client connected alongside several normal clients — publish a burst of events, confirm normal clients get everything promptly while the slow client's buffer fills/drops per policy without affecting others. This is your backpressure proof for NFR2 — record it.

---

## Phase 6 — Observability & Load Testing (Week 3-4)

- [ ] `prom-client` metrics: active connections (per instance + total), events/sec, delivery latency histogram, dropped-event counter, presence online count
- [ ] Grafana dashboard wired to the above
- [ ] k6 load test #1: connection-scale — ramp concurrent connections per instance until resource limits, record the ceiling
- [ ] k6 load test #2: publish throughput — sustained events/sec with delivery latency P50/P95/P99
- [ ] k6/chaos test #3: kill an instance mid-test, measure time-to-offline-detection and reconnect recovery correctness

**Demo checkpoint:** Grafana dashboard live during a load test, with real numbers captured for the README.

---

## Phase 7 — Tests, Docs, Polish (Week 4)

- [ ] Unit tests: registry, backpressure buffer, backfill query logic
- [ ] Integration tests: 2-instance fan-out (automated, not just manually verified)
- [ ] README: architecture diagram, setup instructions, load test results front and center, explicit note on why `socket.io` was avoided
- [ ] Record a short demo video/gif of the Phase 2 and Phase 5 checkpoints specifically — these are your two strongest "prove it" moments and static screenshots undersell them

---

## What NOT to add once this is "done"

Resist scope creep into: multi-region fan-out, native push notifications (APNs/FCM), end-to-end encryption, or a full admin UI. If you have spare time after Phase 7, better spent polishing load-test numbers or writing a clearer README than adding a new feature axis — this project's story is complete at Phase 7.
