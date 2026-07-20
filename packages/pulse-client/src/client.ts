import EventEmitter from 'eventemitter3'
import { WebSocket, WebSocketServer } from 'ws'

export interface PulseClientOptions {
  url: string
  token?: string
  reconnect?: boolean
  reconnectInterval?: number
  maxReconnectAttempts?: number
  backfillEnabled?: boolean
  lastEventId?: string
}

export interface PulseMessage {
  type: 'auth' | 'event' | 'backfill' | 'backfill_complete' | 'backfill_error' | 'connected' | 'error' | 'pong'
  eventId?: string
  channel?: string
  payload?: unknown
  lastEventId?: string
  truncated?: boolean
  oldestAvailableEventId?: string
  message?: string
}

export class PulseClient extends EventEmitter {
  private ws: WebSocket | null = null
  private url: string
  private token?: string
  private reconnect = true
  private reconnectInterval = 1000
  private maxReconnectAttempts = 10
  private reconnectAttempts = 0
  private backfillEnabled = true
  private lastEventId?: string
  private authenticated = false
  private reconnectTimer: NodeJS.Timeout | null = null

  constructor(options: PulseClientOptions) {
    super()
    this.url = options.url
    this.token = options.token
    this.reconnect = options.reconnect ?? true
    this.reconnectInterval = options.reconnectInterval ?? 1000
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 10
    this.backfillEnabled = options.backfillEnabled ?? true
    this.lastEventId = options.lastEventId
  }

  connect(): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      return
    }

    this.ws = new WebSocket(this.url)
    this.ws.on('open', () => {
      this.reconnectAttempts = 0
      this.emit('connected')

      if (this.token) {
        this.authenticate(this.token)
      }
    })

    this.ws.on('message', (data: WebSocket.Data) => {
      try {
        const message = JSON.parse(data.toString()) as PulseMessage
        this.handleMessage(message)
      } catch (err) {
        this.emit('error', { message: 'Failed to parse message', error: err })
      }
    })

    this.ws.on('close', (code, reason) => {
      this.authenticated = false
      this.emit('disconnected', { code, reason: reason.toString() })

      if (this.reconnect && this.reconnectAttempts < this.maxReconnectAttempts) {
        this.scheduleReconnect()
      }
    })

    this.ws.on('error', (err) => {
      this.emit('error', { message: 'WebSocket error', error: err })
    })
  }

  private authenticate(token: string): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'auth', token }))
    }
  }

  private handleMessage(message: PulseMessage): void {
    switch (message.type) {
      case 'connected':
        this.authenticated = true
        this.emit('authenticated')

        if (this.backfillEnabled && this.lastEventId) {
          this.ws?.send(JSON.stringify({ type: 'auth', token: this.token, lastEventId: this.lastEventId }))
        }
        break

      case 'event':
        this.lastEventId = message.eventId || this.lastEventId
        this.emit('event', message)
        break

      case 'backfill':
        this.lastEventId = message.eventId || this.lastEventId
        this.emit('backfill', message)
        break

      case 'backfill_complete':
        this.emit('backfill_complete', message)
        break

      case 'backfill_error':
        this.emit('backfill_error', message)
        break

      case 'error':
        this.emit('error', message)
        break

      case 'pong':
        this.emit('pong')
        break

      default:
        this.emit('message', message)
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
    }

    this.reconnectAttempts++
    this.emit('reconnecting', { attempt: this.reconnectAttempts, maxAttempts: this.maxReconnectAttempts })

    this.reconnectTimer = setTimeout(() => {
      this.connect()
    }, this.reconnectInterval)
  }

  disconnect(): void {
    this.reconnect = false
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.close(1000, 'Client disconnecting')
      this.ws = null
    }
  }

  send(message: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message))
    } else {
      this.emit('error', { message: 'WebSocket is not open' })
    }
  }

  getState(): ConnectionState {
    if (!this.ws) return 'CLOSED'
    switch (this.ws.readyState) {
      case WebSocket.CONNECTING:
        return 'CONNECTING'
      case WebSocket.OPEN:
        return 'OPEN'
      case WebSocket.CLOSING:
        return 'CLOSING'
      case WebSocket.CLOSED:
      default:
        return 'CLOSED'
    }
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN && this.authenticated
  }

  getLastEventId(): string | undefined {
    return this.lastEventId
  }
}
