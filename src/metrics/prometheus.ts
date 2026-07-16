import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import client from 'prom-client'

const logger = createLogger({ module: 'metrics' })

export const metrics = {
  connectionsActive: new client.Gauge({
    name: 'ws_connections_active',
    help: 'Active WebSocket connections',
    labelNames: ['instance_id']
  }),
  connectionsTotal: new client.Counter({
    name: 'ws_connections_total',
    help: 'Total WebSocket connections opened'
  }),
  eventsPublished: new client.Counter({
    name: 'events_published_total',
    help: 'Total events published',
    labelNames: ['channel']
  }),
  eventsDelivered: new client.Counter({
    name: 'events_delivered_total',
    help: 'Total events delivered to clients',
    labelNames: ['channel']
  }),
  eventsDropped: new client.Counter({
    name: 'events_dropped_total',
    help: 'Total events dropped due to backpressure',
    labelNames: ['reason']
  }),
  deliveryLatency: new client.Histogram({
    name: 'event_delivery_latency_seconds',
    help: 'Event delivery latency in seconds',
    labelNames: ['channel'],
    buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1]
  }),
  presenceOnlineUsers: new client.Gauge({
    name: 'presence_online_users',
    help: 'Number of users currently online'
  }),
  fallbackQueueDepth: new client.Gauge({
    name: 'fallback_queue_depth',
    help: 'Number of pending fallback notifications'
  })
}

client.collectDefaultMetrics()

export function setupMetricsRoute(app: import('express').Express): void {
  app.get('/metrics', async (_req, res) => {
    res.setHeader('Content-Type', client.register.contentType)
    res.end(await client.register.metrics())
  })
  logger.info('Metrics route mounted at /metrics')
}
