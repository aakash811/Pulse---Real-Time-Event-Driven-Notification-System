import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { config } from './config/index.js'
import { createWSServer } from './ws/server.js'
import { startGlobalHeartbeatChecker } from './ws/heartbeat.js'
import { setupMetricsRoute } from './metrics/prometheus.js'
import { logger } from './config/logger.js'
import { redis } from './fanout/channels.js'
import { initEventStore } from './events/event.store.js'
import { initFallbackQueue } from './fallback/fallback.queue.js'
import { createPublishApi } from './api/publish.route.js'
import { createPresenceApi } from './presence/presence.api.js'
import { createAdminApi } from './api/admin.route.js'
import { subscribeToAllChannels, resubscribeAllChannels } from './fanout/subscriber.js'
import { correlationId } from './middleware/correlation-id.js'
import { initTracing, shutdownTracing } from './observability/tracing.js'
import { initBloomFilter } from './dedup/bloom-filter.js'
import { initAuditLog } from './audit/audit.log.js'
import { createAdminWSServer, closeAdminWS } from './admin/admin-ws.js'

async function main(): Promise<void> {
  logger.info(
    {
      instanceId: config.instanceId,
      port: config.port,
      redisUrl: config.redisUrl,
      postgresUrl: config.postgresUrl,
      heartbeatIntervalMs: config.heartbeatIntervalMs,
      heartbeatTimeoutMs: config.heartbeatTimeoutMs,
      bufferLimit: config.bufferLimit,
      redisClusterEnabled: config.redisClusterEnabled,
      redisTlsEnabled: config.redisTlsEnabled,
      eventSigningEnabled: config.eventSigningEnabled,
      otelEnabled: config.otelEnabled,
    },
    'Starting Pulse instance'
  )

  const app = express()
  app.set('trust proxy', 1)
  app.use(correlationId)
  app.use(cors())
  app.use(express.json())

  createPublishApi(app)
  createPresenceApi(app)
  createAdminApi(app)
  setupMetricsRoute(app)

  app.get('/health', async (_req, res) => {
    try {
      await redis.ping()
      res.json({ status: 'ok', instanceId: config.instanceId })
    } catch (err) {
      logger.error({ err: (err as Error).message }, 'Health check failed: Redis')
      res.status(503).json({ status: 'degraded', instanceId: config.instanceId, reason: 'redis' })
    }
  })

  const httpServer = app.listen(config.port, () => {
    logger.info({ port: config.port, instanceId: config.instanceId }, 'HTTP server listening')
  })

  const { wss, close } = createWSServer(httpServer)
  startGlobalHeartbeatChecker(config.heartbeatIntervalMs, config.heartbeatTimeoutMs)

  if (config.adminWsEnabled) {
    createAdminWSServer(httpServer)
  }

  try {
    await initEventStore()
    await initFallbackQueue()
    await initAuditLog()
    await initBloomFilter()
    await subscribeToAllChannels(redis)
    if (config.otelEnabled) {
      initTracing()
    }
    logger.info('All subsystems initialized')
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Subsystem initialization failed')
    process.exit(1)
  }

  redis.on('reconnecting', () => {
    logger.warn('Redis reconnecting')
  })

  redis.on('end', async () => {
    logger.warn('Redis connection ended')
  })

  redis.on('connect', async () => {
    logger.info('Redis reconnected, resubscribing')
    await resubscribeAllChannels()
  })

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully')

    const drainPromise = new Promise<void>((resolve) => {
      httpServer.close(() => {
        logger.info('HTTP server closed')
        resolve()
      })
    })

    const wsClosePromise = close()
    const timeoutPromise = new Promise<void>((resolve) => {
      setTimeout(() => {
        logger.warn('Graceful shutdown timeout, forcing close')
        resolve()
      }, 5000)
    })

    await Promise.race([drainPromise, timeoutPromise])
    await Promise.race([wsClosePromise, timeoutPromise])

    closeAdminWS()
    await shutdownTracing()

    logger.info('Shutdown complete')
    process.exit(0)
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((err) => {
  logger.error({ err: err.message, stack: err.stack }, 'Fatal error')
  process.exit(1)
})

