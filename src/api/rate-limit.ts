import { Request, Response, NextFunction } from 'express'
import { redis } from '../fanout/channels.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'rate-limit' })

const WINDOW_MS = 60_000
const MAX_REQUESTS = 100

const LUA_SCRIPT = `
  local key = KEYS[1]
  local limit = tonumber(ARGV[1])
  local window = tonumber(ARGV[2])
  local now = tonumber(ARGV[3])

  local data = redis.call('HMGET', key, 'count', 'resetAt')
  local count = tonumber(data[1]) or 0
  local resetAt = tonumber(data[2]) or 0

  if now > resetAt then
    count = 0
    resetAt = now + window
  end

  if count >= limit then
    return {0, count, resetAt}
  end

  count = count + 1
  redis.call('HMSET', key, 'count', count, 'resetAt', resetAt)
  redis.call('EXPIRE', key, math.ceil(window / 1000) + 1)
  return {1, count, resetAt}
`

export async function rateLimit(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const key = req.ip || req.socket.remoteAddress || 'unknown'
    const rateLimitKey = `ratelimit:${key}`
    const now = Date.now()

    const result = await redis.eval(LUA_SCRIPT, 1, rateLimitKey, MAX_REQUESTS, WINDOW_MS, now) as [number, number, number]

    const [allowed, count, resetAt] = result

    res.setHeader('X-RateLimit-Limit', MAX_REQUESTS.toString())
    res.setHeader('X-RateLimit-Remaining', Math.max(0, MAX_REQUESTS - count).toString())
    res.setHeader('X-RateLimit-Reset', Math.ceil(resetAt / 1000).toString())

    if (!allowed) {
      res.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000).toString())
      res.status(429).json({
        error: 'Too many requests',
        retryAfter: Math.ceil((resetAt - now) / 1000)
      })
      return
    }

    next()
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Rate limit check failed')
    next()
  }
}
