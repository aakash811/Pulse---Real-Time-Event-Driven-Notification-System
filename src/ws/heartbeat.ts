import { createLogger } from '../config/logger.js'
import { registry } from './registry.js'
import { metrics } from '../metrics/prometheus.js'

const logger = createLogger({ module: 'heartbeat' })

export function startGlobalHeartbeatChecker(
  intervalMs: number,
  timeoutMs: number
): NodeJS.Timeout {
  return setInterval(() => {
    const now = Date.now()
    registry.getAll().forEach((connections, userId) => {
      const stale: string[] = []
      connections.forEach((conn) => {
        if (now - conn.lastPongAt > timeoutMs) {
          stale.push(conn.connectionId)
        }
      })
      stale.forEach((connectionId) => {
        logger.warn({ userId, connectionId, reason: 'heartbeat_timeout' }, 'Closing stale connection')
        if (registry.unregister(userId, connectionId)) {
          metrics?.connectionsActive.dec()
        }
      })
    })
  }, intervalMs)
}
