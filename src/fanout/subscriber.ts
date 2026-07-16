import Redis from 'ioredis'
import { registry } from '../ws/registry.js'
import { createLogger } from '../config/logger.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'subscriber' })

export function subscribeToChannels(redis: Redis, channels: string[]): void {
  const subscriber = redis.duplicate()
  subscriber.on('connect', () => {
    logger.info({ channels }, 'Subscribed to channels')
  })

  subscriber.on('message', (channel, message) => {
    try {
      const event = JSON.parse(message) as Event
      const connections = registry.getConnections(event.targetUserId || '')
      if (connections.length === 0) return

      connections.forEach((conn) => {
        conn.send(event)
      })
      logger.debug({ channel, eventId: event.eventId, targetUserId: event.targetUserId, deliveredTo: connections.length }, 'Delivered event')
    } catch (err) {
      logger.warn({ channel, err: (err as Error).message }, 'Failed to process message')
    }
  })

  channels.forEach((channel) => {
    subscriber.subscribe(channel).catch((err) => {
      logger.error({ channel, err: err.message }, 'Subscribe error')
    })
  })
}

export async function subscribeToAllChannels(redis: Redis): Promise<void> {
  const subscriber = redis.duplicate()

  subscriber.on('message', (channel, message) => {
    if (channel !== 'pulse:all') return
    try {
      const event = JSON.parse(message) as Event
      const targetUserId = event.targetUserId
      if (!targetUserId) return

      const connections = registry.getConnections(targetUserId)
      connections.forEach((conn) => {
        conn.send(event)
      })
      logger.debug({ eventId: event.eventId, targetUserId, deliveredTo: connections.length }, 'Delivered event')
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Failed to process message')
    }
  })

  await subscriber.subscribe('pulse:all')
  logger.info('Subscribed to pulse:all')
}
