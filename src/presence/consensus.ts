import Redis from 'ioredis'
import { createLogger } from '../config/logger.js'
import type { ConnectionLike } from '../types.js'

const logger = createLogger({ module: 'presence-consensus' })
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379')

const TOPIC_SUBSCRIBERS_KEY = 'topic:subscribers'
const HEARTBEAT_INTERVAL = 5000

export async function addTopicSubscription(connection: ConnectionLike, channel: string): Promise<void> {
  await redis.sadd(`${TOPIC_SUBSCRIBERS_KEY}:${channel}`, connection.connectionId)
  await redis.expire(`${TOPIC_SUBSCRIBERS_KEY}:${channel}`, 60)
  logger.debug({ connectionId: connection.connectionId, channel }, 'Added topic subscription to consensus')
}

export async function removeTopicSubscription(connectionId: string, channel: string): Promise<void> {
  await redis.srem(`${TOPIC_SUBSCRIBERS_KEY}:${channel}`, connectionId)
  logger.debug({ connectionId, channel }, 'Removed topic subscription from consensus')
}

export async function getTopicSubscribers(channel: string): Promise<string[]> {
  const members = await redis.smembers(`${TOPIC_SUBSCRIBERS_KEY}:${channel}`)
  return members
}

export async function refreshTopicSubscription(connection: ConnectionLike, channel: string): Promise<void> {
  await redis.expire(`${TOPIC_SUBSCRIBERS_KEY}:${channel}`, 60)
}

export async function getTopicChannelsForConnection(connectionId: string): Promise<string[]> {
  const keys = await redis.keys(`${TOPIC_SUBSCRIBERS_KEY}:*`)
  const channels: string[] = []

  for (const key of keys) {
    const members = await redis.smembers(key)
    if (members.includes(connectionId)) {
      channels.push(key.replace(`${TOPIC_SUBSCRIBERS_KEY}:`, ''))
    }
  }

  return channels
}

export async function cleanupStaleSubscriptions(): Promise<void> {
  const keys = await redis.keys(`${TOPIC_SUBSCRIBERS_KEY}:*`)
  let cleaned = 0

  for (const key of keys) {
    const ttl = await redis.ttl(key)
    if (ttl === -1 || ttl === -2) {
      await redis.del(key)
      cleaned++
    }
  }

  if (cleaned > 0) {
    logger.debug({ cleaned }, 'Cleaned stale topic subscriptions')
  }
}

setInterval(() => {
  cleanupStaleSubscriptions().catch((err) => {
    logger.warn({ err: (err as Error).message }, 'Failed to cleanup stale subscriptions')
  })
}, HEARTBEAT_INTERVAL)

