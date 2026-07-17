import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import { getPresenceKey } from '../fanout/channels.js'
import { metrics } from '../metrics/prometheus.js'

const logger = createLogger({ module: 'presence' })

export async function setUserOnline(redis: Redis, userId: string): Promise<number> {
  const key = getPresenceKey(userId)
  const count = await redis.incr(key)
  await redis.expire(key, Math.ceil(config.heartbeatTimeoutMs / 1000) + 5)
  if (count === 1) {
    logger.info({ userId }, 'User came online')
    metrics?.presenceOnlineUsers.inc()
    await publishPresenceChange(redis, userId, true)
  }
  return count
}

export async function refreshPresence(redis: Redis, userId: string): Promise<void> {
  const key = getPresenceKey(userId)
  await redis.expire(key, Math.ceil(config.heartbeatTimeoutMs / 1000) + 5)
}

export async function setUserOffline(redis: Redis, userId: string): Promise<boolean> {
  const key = getPresenceKey(userId)
  const count = await redis.decr(key)
  if (count <= 0) {
    await redis.del(key)
    logger.info({ userId }, 'User went offline')
    metrics?.presenceOnlineUsers.dec()
    await publishPresenceChange(redis, userId, false)
    return true
  }
  return false
}

export async function isUserOnline(redis: Redis, userId: string): Promise<boolean> {
  const key = getPresenceKey(userId)
  const exists = await redis.exists(key)
  return exists === 1
}

export async function getConnectionCount(redis: Redis, userId: string): Promise<number> {
  const key = getPresenceKey(userId)
  const count = await redis.get(key)
  const parsed = parseInt(count || '', 10)
  return Number.isNaN(parsed) ? 0 : parsed
}

async function publishPresenceChange(redis: Redis, userId: string, online: boolean): Promise<void> {
  const event = { type: 'presence_change', userId, online, timestamp: new Date().toISOString() }
  await redis.publish('presence:changes', JSON.stringify(event))
  logger.debug({ userId, online }, 'Published presence change')
}
