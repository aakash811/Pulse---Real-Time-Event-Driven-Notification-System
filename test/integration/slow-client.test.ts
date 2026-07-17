import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { WebSocketServer } from 'ws'
import { createServer } from 'http'
import { registry } from '../../src/ws/registry'
import { Connection } from '../../src/ws/connection'
import { startGlobalHeartbeatChecker } from '../../src/ws/heartbeat'
import { config } from '../../src/config/index'

describe('Slow Client Integration', () => {
  let wss: WebSocketServer
  let server: ReturnType<typeof createServer>

  beforeAll(async () => {
    server = createServer()
    wss = new WebSocketServer({ server, path: '/ws' })
    await new Promise<void>((resolve) => server.listen(0, () => resolve()))

    wss.on('connection', (socket, req) => {
      const url = new URL(req.url || '/', 'http://localhost')
      const token = url.searchParams.get('token') || ''

      const finalizeAuth = () => {
        const connection = new Connection('user1', socket)
        registry.register('user1', connection)

        connection.startHeartbeat(
          config.heartbeatIntervalMs,
          config.heartbeatTimeoutMs,
          () => registry.unregister('user1', connection.connectionId)
        )

        socket.on('message', () => {})
        socket.on('close', () => registry.unregister('user1', connection.connectionId))
        socket.on('error', () => registry.unregister('user1', connection.connectionId))
      }

      finalizeAuth()
    })
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => wss.close(() => resolve()))
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('does not grow buffer unbounded for slow consumer', async () => {
    const connection = new Connection('user1', {
      readyState: 1,
      send: () => false,
      close: () => {},
      on: () => {},
      ping: () => {},
      terminate: () => {}
    } as any)

    for (let i = 0; i < 200; i++) {
      connection.send({ type: 'event', id: i })
    }

    expect(connection.outboundBuffer.length).toBeLessThanOrEqual(config.bufferLimit)
  })
})
