import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ConnectionRegistry } from '../../src/ws/registry'
import type { ConnectionLike } from '../../src/types'

function createMockConnection(userId: string, connectionId: string): ConnectionLike {
  return {
    connectionId,
    userId,
    socket: { readyState: 1, close: vi.fn() } as any,
    outboundBuffer: [],
    channelSubscriptions: new Set(),
    lastPongAt: Date.now(),
    send: vi.fn().mockReturnValue(true),
    close: vi.fn(),
    addChannel: vi.fn(),
    removeChannel: vi.fn(),
    isOpen: vi.fn().mockReturnValue(true)
  }
}

describe('ConnectionRegistry', () => {
  let registry: ConnectionRegistry

  beforeEach(() => {
    registry = new ConnectionRegistry()
  })

  it('registers a connection', () => {
    const conn = createMockConnection('user1', 'conn1')
    registry.register('user1', conn)
    expect(registry.hasUser('user1')).toBe(true)
    expect(registry.getConnections('user1')).toHaveLength(1)
  })

  it('supports multiple connections per user', () => {
    const conn1 = createMockConnection('user1', 'conn1')
    const conn2 = createMockConnection('user1', 'conn2')
    registry.register('user1', conn1)
    registry.register('user1', conn2)
    expect(registry.getConnections('user1')).toHaveLength(2)
  })

  it('unregisters a connection', () => {
    const conn = createMockConnection('user1', 'conn1')
    registry.register('user1', conn)
    registry.unregister('user1', 'conn1')
    expect(registry.hasUser('user1')).toBe(false)
  })

  it('returns empty for unknown user', () => {
    expect(registry.getConnections('unknown')).toHaveLength(0)
  })

  it('tracks total connections', () => {
    registry.register('user1', createMockConnection('user1', 'conn1'))
    registry.register('user2', createMockConnection('user2', 'conn2'))
    expect(registry.totalConnections).toBe(2)
  })
})
