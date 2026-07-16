import express from 'express'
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
import { subscribeToAllChannels } from './fanout/subscriber.js'

async function main(): Promise<void> {
  logger.info(
    {
      instanceId: config.instanceId,
      port: config.port,
      redisUrl: config.redisUrl,
      postgresUrl: config.postgresUrl,
      heartbeatIntervalMs: config.heartbeatIntervalMs,
      heartbeatTimeoutMs: config.heartbeatTimeoutMs,
      bufferLimit: config.bufferLimit
    },
    'Starting Pulse instance'
  )

  const app = express()
  app.use(express.json())

  createPublishApi(app)
  createPresenceApi(app)
  setupMetricsRoute(app)

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', instanceId: config.instanceId })
  })

  const httpServer = app.listen(config.port, () => {
    logger.info({ port: config.port, instanceId: config.instanceId }, 'HTTP server listening')
  })

  const { wss, close } = createWSServer(httpServer)
  startGlobalHeartbeatChecker(config.heartbeatIntervalMs, config.heartbeatTimeoutMs)

  try {
    await initEventStore()
    await initFallbackQueue()
    await subscribeToAllChannels(redis)
    logger.info('All subsystems initialized')
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Subsystem initialization failed')
  }

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down')
    await close()
    httpServer.close()
    process.exit(0)
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((err) => {
  logger.error({ err: err.message, stack: err.stack }, 'Fatal error')
  process.exit(1)
})
