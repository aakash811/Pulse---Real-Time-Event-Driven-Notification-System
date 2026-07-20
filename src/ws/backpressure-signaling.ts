import { Event, ConnectionLike } from '../types.js'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import { metrics } from '../metrics/prometheus.js'

const logger = createLogger({ module: 'backpressure' })

export interface BackpressureSignal {
  type: 'throttle' | 'drop' | 'buffer_full'
  bufferUsage: number
  bufferLimit: number
  timestamp: number
}

export function createBackpressureSignal(connection: ConnectionLike): BackpressureSignal | null {
  const bufferUsage = connection.outboundBuffer.length
  if (bufferUsage >= config.bufferLimit) {
    return {
      type: 'buffer_full',
      bufferUsage,
      bufferLimit: config.bufferLimit,
      timestamp: Date.now(),
    }
  }
  if (bufferUsage > config.bufferLimit * 0.8) {
    return {
      type: 'throttle',
      bufferUsage,
      bufferLimit: config.bufferLimit,
      timestamp: Date.now(),
    }
  }
  return null
}

export function shouldDropEvent(connection: ConnectionLike): boolean {
  return connection.outboundBuffer.length >= config.bufferLimit
}

export function getBackpressureMetrics(connection: ConnectionLike): { usage: number; limit: number; percentage: number } {
  const usage = connection.outboundBuffer.length
  return {
    usage,
    limit: config.bufferLimit,
    percentage: Math.round((usage / config.bufferLimit) * 100),
  }
}

export function sendThrottleSignal(connection: ConnectionLike): void {
  const signal = createBackpressureSignal(connection)
  if (signal) {
    try {
      connection.send({
        type: 'backpressure_signal',
        signal,
      })
      logger.debug({ connectionId: connection.connectionId, signal }, 'Sent backpressure signal')
    } catch (err) {
      logger.warn({ connectionId: connection.connectionId, err: (err as Error).message }, 'Failed to send backpressure signal')
    }
  }
}
