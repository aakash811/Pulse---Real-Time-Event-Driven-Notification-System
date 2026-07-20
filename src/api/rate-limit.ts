import { Request, Response, NextFunction } from 'express'
import { redis } from '../fanout/channels.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'rate-limit' })

const WINDOW_MS = 60_000
const GLOBAL_MAX_REQUESTS = 100
const CHANNEL_MAX_REQUESTS = 50
const USER_MAX_REQUESTS = 30

const LUA_SCRIPT = `
  local ipKey = KEYS[1]
  local channelKey = KEYS[2]
  local userKey = KEYS[3]
  local globalLimit = tonumber(ARGV[1])
  local channelLimit = tonumber(ARGV[2])
  local userLimit = tonumber(ARGV[3])
  local window = tonumber(ARGV[4])
  local now = tonumber(ARGV[5])

  local function checkAndIncrement(key, limit)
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
  end

  local globalResult = checkAndIncrement(ipKey, globalLimit)
  if globalResult[1] == 0 then
    return {0, 'global', globalResult[2], globalResult[3]}
  end

  if channelKey and channelKey ~= '' then
    local channelResult = checkAndIncrement(channelKey, channelLimit)
    if channelResult[1] == 0 then
      return {0, 'channel', channelResult[2], channelResult[3]}
    end
  end

  if userKey and userKey ~= '' then
    local userResult = checkAndIncrement(userKey, userLimit)
    if userResult[1] == 0 then
      return {0, 'user', userResult[2], userResult[3]}
    end
  end

  return {1, globalResult[2], globalResult[3]}
`

export async function rateLimit(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown'
    const ipKey = `ratelimit:${ip}`
    const channel = req.body?.channel as string | undefined
    const targetUserId = req.body?.targetUserId as string | undefined
    const channelKey = channel ? `ratelimit:channel:${channel}` : ''
    const userKey = targetUserId ? `ratelimit:user:${targetUserId}` : ''
    const now = Date.now()

    const keys = [ipKey, channelKey, userKey]
    const result = await redis.eval(
      LUA_SCRIPT,
      3,
      ipKey,
      channelKey,
      userKey,
      GLOBAL_MAX_REQUESTS,
      CHANNEL_MAX_REQUESTS,
      USER_MAX_REQUESTS,
      WINDOW_MS,
      now
    ) as [number, string, number, number]

    const [allowed, limitType, count, resetAt] = result

    const limit = limitType === 'channel' ? CHANNEL_MAX_REQUESTS : limitType === 'user' ? USER_MAX_REQUESTS : GLOBAL_MAX_REQUESTS
    res.setHeader('X-RateLimit-Limit', limit.toString())
    res.setHeader('X-RateLimit-Remaining', Math.max(0, limit - count).toString())
    res.setHeader('X-RateLimit-Reset', Math.ceil(resetAt / 1000).toString())

    if (!allowed) {
      res.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000).toString())
      res.status(429).json({
        error: 'Too many requests',
        limitType,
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

