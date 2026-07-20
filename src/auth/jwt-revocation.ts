import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'jwt-revocation' })
const redis = new Redis(config.redisUrl)

const REVOCATION_PREFIX = 'jwt:revoked:'
const DEFAULT_TTL = 60 * 60 * 1000

export async function revokeToken(jti: string, ttlMs = DEFAULT_TTL): Promise<void> {
  const key = `${REVOCATION_PREFIX}${jti}`
  await redis.setex(key, Math.ceil(ttlMs / 1000), '1')
  logger.debug({ jti }, 'Token revoked')
}

export async function isTokenRevoked(jti: string): Promise<boolean> {
  const key = `${REVOCATION_PREFIX}${jti}`
  const result = await redis.exists(key)
  return result === 1
}

export async function revokeAllUserTokens(userId: string): Promise<void> {
  const pattern = `${REVOCATION_PREFIX}*:${userId}:*`
  const keys = await redis.keys(pattern)
  if (keys.length > 0) {
    await redis.del(...keys)
    logger.info({ userId, count: keys.length }, 'Revoked all user tokens')
  }
}

export async function getRevokedTokenCount(): Promise<number> {
  const keys = await redis.keys(`${REVOCATION_PREFIX}*`)
  return keys.length
}
