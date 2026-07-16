import type { ConnectionLike } from '../types.js'

export class Connection implements ConnectionLike {
  public readonly connectionId: string
  public readonly userId: string
  public readonly socket: import('ws').WebSocket
  public outboundBuffer: unknown[] = []
  public channelSubscriptions: Set<string> = new Set()
  public lastPongAt: number = Date.now()
  private closed = false
  private heartbeatTimer: NodeJS.Timeout | null = null
  private timeoutTimer: NodeJS.Timeout | null = null
  public disconnected = false

  constructor(userId: string, socket: import('ws').WebSocket) {
    this.connectionId = `conn-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
    this.userId = userId
    this.socket = socket
  }

  send(event: unknown): boolean {
    if (this.closed) return false
    const message = JSON.stringify(event)
    const readyState = this.socket.readyState
    if (readyState === 1) {
      this.socket.send(message)
      return true
    }
    this.outboundBuffer.push(event)
    return false
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return
    this.closed = true
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    if (this.timeoutTimer) {
      clearInterval(this.timeoutTimer)
      this.timeoutTimer = null
    }
    try {
      this.socket.close(code, reason)
    } catch {
      // ignore close errors
    }
  }

  addChannel(channel: string): void {
    this.channelSubscriptions.add(channel)
  }

  removeChannel(channel: string): void {
    this.channelSubscriptions.delete(channel)
  }

  isOpen(): boolean {
    return !this.closed && this.socket.readyState === 1
  }

  startHeartbeat(intervalMs: number, timeoutMs: number, onTimeout: () => void): void {
    this.heartbeatTimer = setInterval(() => {
      if (!this.isOpen()) {
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
        return
      }
      try {
        this.socket.ping()
      } catch {
        onTimeout()
      }
    }, intervalMs)

    this.timeoutTimer = setInterval(() => {
      if (!this.isOpen()) {
        if (this.timeoutTimer) clearInterval(this.timeoutTimer)
        return
      }
      if (Date.now() - this.lastPongAt > timeoutMs) {
        onTimeout()
      }
    }, intervalMs)

    this.socket.on('pong', () => {
      this.lastPongAt = Date.now()
    })
  }
}
