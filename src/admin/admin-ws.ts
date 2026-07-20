import { WebSocketServer, WebSocket } from 'ws'
import { createLogger } from '../config/logger.js'
import { registry } from '../ws/registry.js'

const logger = createLogger({ module: 'admin-ws' })

let wss: WebSocketServer | null = null
const clients = new Set<WebSocket>()
let lastSnapshot: { totalInstances: number; totalConnections: number; instances: Array<{ instanceId: string; connections: number; uniqueUsers: number }> } | null = null

export function createAdminWSServer(server: import('http').Server): void {
  wss = new WebSocketServer({ server, path: '/admin/ws' })

  wss.on('connection', (ws, req) => {
    const authHeader = req.headers['x-admin-key'] || req.headers['authorization']
    const adminKey = process.env.ADMIN_API_KEY

    if (adminKey && authHeader !== adminKey) {
      ws.close(4001, 'Unauthorized')
      return
    }

    clients.add(ws)
    logger.info('Admin WS client connected')

    sendSnapshot(ws)

    ws.on('close', () => {
      clients.delete(ws)
      logger.info('Admin WS client disconnected')
    })

    ws.on('error', (err) => {
      logger.warn({ err: err.message }, 'Admin WS client error')
      clients.delete(ws)
    })
  })

  logger.info('Admin WebSocket server initialized at /admin/ws')
}

export function broadcastAdminUpdate(type: string, data: unknown): void {
  if (type === 'snapshot') {
    lastSnapshot = data as typeof lastSnapshot
  }

  const message = JSON.stringify({ type, data, timestamp: Date.now() })
  clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message)
    }
  })
}

export function broadcastDiff(): void {
  if (!lastSnapshot) {
    return
  }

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

    const newSnapshot = {
      totalInstances: instances.size,
      totalConnections: Array.from(instances.values()).reduce((sum, i) => sum + i.connections, 0),
      instances: Array.from(instances.entries()).map(([instanceId, data]) => ({
        instanceId,
        connections: data.connections,
        uniqueUsers: data.users.length,
      })),
    }

    const diff = computeDiff(lastSnapshot, newSnapshot)
    lastSnapshot = newSnapshot

    if (diff.changed) {
      const message = JSON.stringify({
        type: 'diff',
        data: diff,
        timestamp: Date.now(),
      })

      clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(message)
        }
      })
    }
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Failed to compute admin diff')
  }
}

function computeDiff(oldSnap: typeof lastSnapshot, newSnap: typeof lastSnapshot): { changed: boolean; added: number; removed: number; updated: number } {
  if (!oldSnap || !newSnap) {
    return { changed: true, added: 0, removed: 0, updated: 0 }
  }

  let added = 0
  let removed = 0
  let updated = 0

  const oldMap = new Map(oldSnap.instances.map(i => [i.instanceId, i]))
  const newMap = new Map(newSnap.instances.map(i => [i.instanceId, i]))

  for (const [id, newInst] of newMap) {
    const oldInst = oldMap.get(id)
    if (!oldInst) {
      added++
    } else if (oldInst.connections !== newInst.connections || oldInst.uniqueUsers !== newInst.uniqueUsers) {
      updated++
    }
  }

  for (const [id] of oldMap) {
    if (!newMap.has(id)) {
      removed++
    }
  }

  return {
    changed: added > 0 || removed > 0 || updated > 0,
    added,
    removed,
    updated,
  }
}

function sendSnapshot(ws: WebSocket): void {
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

    const snapshot = {
      totalInstances: instances.size,
      totalConnections: Array.from(instances.values()).reduce((sum, i) => sum + i.connections, 0),
      instances: Array.from(instances.entries()).map(([instanceId, data]) => ({
        instanceId,
        connections: data.connections,
        uniqueUsers: data.users.length,
      })),
    }

    lastSnapshot = snapshot

    const message = JSON.stringify({
      type: 'snapshot',
      data: snapshot,
      timestamp: Date.now(),
    })

    ws.send(message)
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Failed to send admin snapshot')
  }
}

export function closeAdminWS(): void {
  if (wss) {
    clients.forEach((client) => {
      try {
        client.close(1000, 'Server shutting down')
      } catch {
        // ignore
      }
    })
    wss.close()
    logger.info('Admin WebSocket server closed')
  }
}
