import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'redis' })

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 3,
  retryStrategy: (times) => {
    const delay = Math.min(100 * times, 2000)
    return delay
  }
})

redis.on('connect', () => {
  logger.info('Connected to Redis')
})

redis.on('error', (err) => {
  logger.error({ err: err.message }, 'Redis error')
})

redis.on('reconnecting', () => {
  logger.warn('Reconnecting to Redis')
})

export function getUserChannel(userId: string): string {
  return `user:${userId}`
}

export function getTopicChannel(topic: string): string {
  return `topic:${topic}`
}

export function getEventSeqKey(channel: string): string {
  return `events:seq:${channel}`
}

export function getPresenceKey(userId: string): string {
  return `presence:${userId}`
}

export function getFallbackQueueKey(): string {
  return 'fallback:queue'
}
