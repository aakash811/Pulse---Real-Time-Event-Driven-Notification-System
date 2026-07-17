import { Router, Request, Response, NextFunction } from 'express'
import { createLogger } from '../config/logger.js'
import { registry } from '../ws/registry.js'
import { metrics } from '../metrics/prometheus.js'

const logger = createLogger({ module: 'admin-api' })
const ADMIN_API_KEY = process.env.ADMIN_API_KEY

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const key = req.header('X-Admin-Key') || req.query.adminKey
  if (!ADMIN_API_KEY || !key || key !== ADMIN_API_KEY) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  next()
}

export function createAdminApi(app: Router): void {
  app.get('/admin/instances', requireAdminAuth, (_req, res) => {
    try {
      const instances = new Map<string, { connections: number; users: string[] }>()

      registry.getAll().forEach((connections, userId) => {
        connections.forEach((conn: any) => {
          const instanceId = conn.instanceId || 'unknown'
          const existing = instances.get(instanceId) || { connections: 0, users: [] as string[] }
          existing.connections++
          if (!existing.users.includes(userId)) {
            existing.users.push(userId)
          }
          instances.set(instanceId, existing)
        })
      })

      const result = Array.from(instances.entries()).map(([instanceId, data]) => ({
        instanceId,
        connections: data.connections,
        uniqueUsers: data.users.length,
      }))

      res.json({
        totalInstances: result.length,
        totalConnections: result.reduce((sum, i) => sum + i.connections, 0),
        instances: result,
      })
    } catch (err) {
      logger.error({ err: (err as Error).message }, 'Admin query failed')
      res.status(500).json({ error: 'Admin query failed' })
    }
  })

  app.get('/admin/metrics', requireAdminAuth, (_req, res) => {
    try {
      const readMetric = (m: any) => {
        if (!m) return null
        const val: any = {}
        m.get((value: any, labels: any) => {
          const key = Object.keys(labels || {}).length ? JSON.stringify(labels) : 'value'
          val[key] = value
        })
        return val
      }

      res.json({
        ws_connections_active: readMetric(metrics.connectionsActive),
        ws_connections_total: readMetric(metrics.connectionsTotal),
        events_published_total: readMetric(metrics.eventsPublished),
        events_delivered_total: readMetric(metrics.eventsDelivered),
        events_dropped_total: readMetric(metrics.eventsDropped),
        presence_online_users: readMetric(metrics.presenceOnlineUsers),
        fallback_queue_depth: readMetric(metrics.fallbackQueueDepth),
      })
    } catch (err) {
      logger.error({ err: (err as Error).message }, 'Admin metrics failed')
      res.status(500).json({ error: 'Admin metrics failed' })
    }
  })
}
