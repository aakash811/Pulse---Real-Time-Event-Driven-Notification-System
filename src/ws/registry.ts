import { ConnectionLike } from '../types.js'
import { setUserOnline, setUserOffline } from '../presence/presence.service.js'
import { redis } from '../fanout/channels.js'

export class ConnectionRegistry {
  private registry: Map<string, Set<ConnectionLike>> = new Map()

  register(userId: string, connection: ConnectionLike): void {
    const existing = this.registry.get(userId)
    if (existing) {
      existing.add(connection)
    } else {
      this.registry.set(userId, new Set([connection]))
    }
    setUserOnline(redis, userId).catch(() => {})
  }

  unregister(userId: string, connectionId: string): void {
    const connections = this.registry.get(userId)
    if (!connections) return

    let found = false
    connections.forEach((c) => {
      if (c.connectionId === connectionId) {
        found = true
      }
    })

    if (!found) return

    const toRemove: ConnectionLike[] = []
    connections.forEach((c) => {
      if (c.connectionId === connectionId) {
        toRemove.push(c)
      }
    })

    toRemove.forEach((c) => {
      connections.delete(c)
    })

    if (connections.size === 0) {
      this.registry.delete(userId)
      setUserOffline(redis, userId).catch(() => {})
    }
  }

  getConnections(userId: string): ConnectionLike[] {
    const connections = this.registry.get(userId)
    return connections ? Array.from(connections) : []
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
