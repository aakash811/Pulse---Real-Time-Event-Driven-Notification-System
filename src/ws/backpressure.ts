import type { ConnectionLike } from '../types.js'
import { config } from '../config/index.js'
import { registry } from './registry.js'

export class OutboundBuffer {
  private buffer: unknown[] = []
  private readonly limit: number
  private droppedCount = 0

  constructor(limit = config.bufferLimit) {
    this.limit = limit
  }

  push(event: unknown): boolean {
    if (this.buffer.length >= this.limit) {
      this.buffer.shift()
      this.droppedCount++
      return false
    }
    this.buffer.push(event)
    return true
  }

  flush(connection: ConnectionLike): void {
    while (this.buffer.length > 0) {
      const event = this.buffer[0]
      if (!connection.send(event)) {
        break
      }
      this.buffer.shift()
    }
  }

  get length(): number {
    return this.buffer.length
  }

  get drops(): number {
    return this.droppedCount
  }
}

export function handleBackpressure(
  connection: ConnectionLike,
  event: unknown,
  limit = config.bufferLimit
): boolean {
  const currentLength = connection.outboundBuffer.length
  if (currentLength >= limit) {
    const oldest = connection.outboundBuffer.shift()
    if (oldest !== undefined) {
      // drop oldest per rules.md policy
      return false
    }
  }
  connection.outboundBuffer.push(event)
  return true
}

export function flushBuffer(connection: ConnectionLike): void {
  while (connection.outboundBuffer.length > 0) {
    const event = connection.outboundBuffer[0]
    const sent = connection.send(event)
    if (!sent) break
    connection.outboundBuffer.shift()
  }
}
