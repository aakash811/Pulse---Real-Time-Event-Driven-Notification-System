import Redis from 'ioredis'
import { registry } from '../ws/registry.js'
import { createLogger } from '../config/logger.js'
import { getUserChannel, getTopicChannel } from './channels.js'
import { metrics } from '../metrics/prometheus.js'
import { getRedisCluster } from './redis-cluster.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'subscriber' })

const topicSubscribers: Map<string, Set<string>> = new Map()
let subscriber: Redis | null = null

export function addTopicSubscription(connectionId: string, topic: string): string {
  const channel = getTopicChannel(topic)
  let subscribers = topicSubscribers.get(channel)
  if (!subscribers) {
    subscribers = new Set()
    topicSubscribers.set(channel, subscribers)
  }
  subscribers.add(connectionId)
  return channel
}

export function removeTopicSubscription(connectionId: string, topic: string): void {
  const channel = getTopicChannel(topic)
  const subscribers = topicSubscribers.get(channel)
  if (subscribers) {
    subscribers.delete(connectionId)
    if (subscribers.size === 0) {
      topicSubscribers.delete(channel)
    }
  }
}

export async function subscribeToAllChannels(redis: Redis): Promise<void> {
  const cluster = getRedisCluster()
  subscriber = cluster || redis.duplicate()

  subscriber.on('message', (channel, message) => {
    if (!message) return
    try {
      const event = JSON.parse(message.toString()) as Event

      if (channel === 'pulse:all') {
        const targetUserId = event.targetUserId
        if (!targetUserId) return

        const start = Date.now()
        const connections = registry.getConnections(targetUserId)
        connections.forEach((conn) => {
          conn.send(event)
        })
        const latency = (Date.now() - start) / 1000
        metrics?.eventsDelivered.inc({ channel: event.channel })
        metrics?.deliveryLatency.observe({ channel: event.channel }, latency)
        logger.debug({ eventId: event.eventId, targetUserId, deliveredTo: connections.length, latency }, 'Delivered user event')
        return
      }

      if (channel.startsWith('topic:')) {
        const subscribers = topicSubscribers.get(channel)
        if (!subscribers || subscribers.size === 0) return

        const start = Date.now()
        let delivered = 0
        subscribers.forEach((connectionId) => {
          const conn = registry.getConnection(connectionId)
          if (conn) {
            conn.send(event)
            delivered++
          }
        })
        const latency = (Date.now() - start) / 1000
        if (delivered > 0) {
          metrics?.eventsDelivered.inc({ channel: event.channel })
          metrics?.deliveryLatency.observe({ channel: event.channel }, latency)
        }
        logger.debug({ eventId: event.eventId, channel, deliveredTo: delivered, latency }, 'Delivered topic event')
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Failed to process message')
    }
  })

  subscriber.on('reconnecting', () => {
    logger.warn('Redis subscriber reconnecting, will resubscribe')
  })

  subscriber.on('end', () => {
    logger.warn('Redis subscriber connection ended')
  })

  await subscriber.subscribe('pulse:all')
  logger.info('Subscribed to pulse:all')
}

export async function resubscribeAllChannels(): Promise<void> {
  if (!subscriber) return
  try {
    await subscriber.subscribe('pulse:all')
    const activeChannels = Array.from(topicSubscribers.keys())
    for (const channel of activeChannels) {
      await subscriber.subscribe(channel)
    }
    logger.info('Resubscribed to all channels after reconnect')
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Resubscribe failed')
  }
}

export async function subscribeToTopic(channel: string): Promise<void> {
  if (!subscriber) return
  try {
    await subscriber.subscribe(channel)
    logger.info({ channel }, 'Subscribed to topic channel')
  } catch (err) {
    logger.error({ channel, err: (err as Error).message }, 'Failed to subscribe to topic')
  }
}

export async function unsubscribeFromTopic(channel: string): Promise<void> {
  if (!subscriber) return
  try {
    await subscriber.unsubscribe(channel)
    logger.info({ channel }, 'Unsubscribed from topic channel')
  } catch (err) {
    logger.error({ channel, err: (err as Error).message }, 'Failed to unsubscribe from topic')
  }
}

