import { Router, Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { redis } from '../fanout/channels.js'
import { publishEvent, getNextEventSeq } from '../fanout/publisher.js'
import { insertEvent } from '../events/event.store.js'
import { getConnectionCount } from '../presence/presence.service.js'
import { enqueueFallback } from '../fallback/fallback.queue.js'
import { createEvent } from '../events/event.model.js'
import { createLogger } from '../config/logger.js'
import { rateLimit } from './rate-limit.js'
import type { Event } from '../types.js'
import crypto from 'crypto'

const logger = createLogger({ module: 'publish-api' })
const PUBLISH_API_KEY = process.env.PUBLISH_API_KEY

function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

function requireApiKey(req: Request, res: Response, next: NextFunction): void {
  if (!PUBLISH_API_KEY) {
    logger.error('PUBLISH_API_KEY is not set')
    res.status(500).json({ error: 'Server misconfigured' })
    return
  }
  const key = req.header('X-Publish-Key')
  if (!key || !safeEqual(key, PUBLISH_API_KEY)) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  next()
}

const CHANNEL_PATTERN = /^[a-zA-Z0-9_\-:]{1,128}$/
const USER_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/

const PublishSchema = z.object({
  channel: z.string().min(1).max(128).regex(CHANNEL_PATTERN, 'Invalid channel format'),
  payload: z.unknown(),
  targetUserId: z.string().regex(USER_ID_PATTERN, 'Invalid targetUserId format').optional()
})

export function createPublishApi(app: Router): void {
  app.post('/events', rateLimit, requireApiKey, async (req, res) => {
    try {
      const body = PublishSchema.parse(req.body)
      const seq = await getNextEventSeq(redis, body.channel)
      const event = createEvent(body.channel, body.payload, body.targetUserId, seq)

      const persisted = await insertEvent(event)
      await publishEvent(redis, persisted)

      if (body.targetUserId) {
        const count = await getConnectionCount(redis, body.targetUserId)
        if (count === 0) {
          await enqueueFallback(body.targetUserId, persisted)
        }
      }

      res.status(201).json({ eventId: persisted.eventId, channel: persisted.channel, createdAt: persisted.createdAt })
    } catch (err) {
      if (err instanceof z.ZodError) {
        logger.warn({ err: err.errors }, 'Invalid publish payload')
        res.status(400).json({ error: 'Invalid payload', details: err.errors })
        return
      }
      logger.error({ err: (err as Error).message }, 'Publish failed')
      res.status(500).json({ error: 'Publish failed' })
    }
  })
}
