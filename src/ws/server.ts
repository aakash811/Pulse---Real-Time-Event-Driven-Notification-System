import { WebSocketServer, WebSocket } from 'ws'
import { createServer } from 'node:http'
import { config } from '../config/index.js'
import { verifyJwt } from '../auth/jwt.middleware.js'
import { registry } from './registry.js'
import { Connection } from './connection.js'
import { startGlobalHeartbeatChecker } from './heartbeat.js'
import { createLogger } from '../config/logger.js'
import { metrics } from '../metrics/prometheus.js'

const logger = createLogger({ module: 'ws-server' })

export function createWSServer(httpServer?: ReturnType<typeof createServer>): {
  wss: WebSocketServer
  httpServer: ReturnType<typeof createServer>
  close: () => Promise<void>
} {
  const server = httpServer || createServer()

  const wss = new WebSocketServer({
    server: server,
    path: '/ws'
  })

  const markDisconnected = (connection: Connection, userId: string) => {
    if (connection.disconnected) return
    connection.disconnected = true
    registry.unregister(userId, connection.connectionId)
    metrics?.connectionsActive.dec()
  }

  wss.on('connection', (socket, req) => {
    const url = new URL(req.url || '/', 'http://localhost')
    const token = url.searchParams.get('token') || ''

    logger.info(
      { url: req.url, hasToken: !!token, instanceId: config.instanceId },
      'WS connection attempt'
    )

    const finalizeAuth = () => {
      let userId: string | null = null
      let closeCode: number | null = null

      try {
        if (!token) {
          throw new Error('Missing token')
        }
        const payload = verifyJwt(token)
        userId = payload.userId
      } catch (err) {
        closeCode = 4001
        logger.warn({ reason: (err as Error).message }, 'Auth failed')
      }

      if (!userId) {
        logger.warn('Closing connection: auth failed')
        try {
          socket.close(closeCode || 4001, 'Authentication failed')
        } catch (err) {
          logger.error({ err: (err as Error).message }, 'Failed to close socket after auth failure')
        }
        return
      }

      const connection = new Connection(userId, socket)
      registry.register(userId, connection)

      logger.info(
        { userId, connectionId: connection.connectionId, instanceId: config.instanceId },
        'Client connected'
      )

      metrics?.connectionsActive.inc()

      connection.startHeartbeat(
        config.heartbeatIntervalMs,
        config.heartbeatTimeoutMs,
        () => {
          logger.warn({ userId, connectionId: connection.connectionId }, 'Heartbeat timeout')
          markDisconnected(connection, userId)
        }
      )

      socket.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString())
          if (message.type === 'auth' && message.token) {
            const payload = verifyJwt(message.token)
            const newUserId = payload.userId
            registry.unregister(connection.userId, connection.connectionId)
            registry.register(newUserId, connection)
            logger.info(
              { userId: newUserId, connectionId: connection.connectionId },
              'Late auth completed'
            )
            connection.send({ type: 'auth_ok', userId: newUserId })
            return
          }
          if (message.type === 'subscribe' && message.channel) {
            connection.addChannel(message.channel)
            connection.send({ type: 'subscribed', channel: message.channel })
            return
          }
          if (message.type === 'unsubscribe' && message.channel) {
            connection.removeChannel(message.channel)
            connection.send({ type: 'unsubscribed', channel: message.channel })
            return
          }
          connection.send({ type: 'ack', echo: message })
        } catch (err) {
          logger.warn(
            { userId: connection.userId, connectionId: connection.connectionId, err: (err as Error).message },
            'Bad message'
          )
        }
      })

      socket.on('close', () => {
        logger.info(
          { userId, connectionId: connection.connectionId },
          'Client disconnected'
        )
        markDisconnected(connection, userId)
      })

      socket.on('error', (err) => {
        logger.error(
          { userId, connectionId: connection.connectionId, err: err.message },
          'Socket error'
        )
        markDisconnected(connection, userId)
      })

      connection.send({ type: 'connected', connectionId: connection.connectionId, instanceId: config.instanceId })
    }

    try {
      finalizeAuth()
    } catch (err) {
      logger.error({ err: (err as Error).message, stack: (err as Error).stack }, 'Unhandled error in WS connection handler')
      socket.close(1011, 'Internal server error')
    }
  })

  wss.on('error', (err) => {
    logger.error({ err: err.message }, 'WS server error')
  })

  return {
    wss,
    httpServer: server,
    close: () =>
      new Promise<void>((resolve) => {
        wss.close(() => resolve())
        server.close(() => resolve())
      })
  }
}
