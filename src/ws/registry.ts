import { ConnectionLike } from '../types.js'
import { setUserOnline, setUserOffline } from '../presence/presence.service.js'
import { redis } from '../fanout/channels.js'
import { metrics } from '../metrics/prometheus.js'

export class ConnectionRegistry {
  private registry: Map<string, Set<ConnectionLike>> = new Map()
  private byConnectionId: Map<string, ConnectionLike> = new Map()

  register(userId: string, connection: ConnectionLike): void {
    const existing = this.registry.get(userId)
    if (existing) {
      existing.add(connection)
    } else {
      this.registry.set(userId, new Set([connection]))
    }
    this.byConnectionId.set(connection.connectionId, connection)
    setUserOnline(redis, userId).catch(() => {})
    metrics?.connectionsTotal.inc()
  }

  unregister(userId: string, connectionId: string): boolean {
    const connections = this.registry.get(userId)
    if (!connections) return false

    let found = false
    connections.forEach((c) => {
      if (c.connectionId === connectionId) {
        found = true
      }
    })

    if (!found) return false

    const toRemove: ConnectionLike[] = []
    connections.forEach((c) => {
      if (c.connectionId === connectionId) {
        toRemove.push(c)
      }
    })

    toRemove.forEach((c) => {
      connections.delete(c)
      this.byConnectionId.delete(c.connectionId)
    })

    if (connections.size === 0) {
      this.registry.delete(userId)
      setUserOffline(redis, userId).catch(() => {})
    }
    return true
  }

  getConnections(userId: string): ConnectionLike[] {
    const connections = this.registry.get(userId)
    return connections ? Array.from(connections) : []
  }

  getConnection(connectionId: string): ConnectionLike | undefined {
    return this.byConnectionId.get(connectionId)
  }

  getAll(): Map<string, Set<ConnectionLike>> {
    return this.registry
  }

  get size(): number {
    return this.registry.size
  }

  get totalConnections(): number {
    let total = 0
    this.registry.forEach((set) => {
      total += set.size
    })
    return total
  }

  hasUser(userId: string): boolean {
    return this.registry.has(userId) && (this.registry.get(userId)?.size ?? 0) > 0
  }
}

export const registry = new ConnectionRegistry()
