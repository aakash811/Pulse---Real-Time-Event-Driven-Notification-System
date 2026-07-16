import { Router } from 'express'
import { z } from 'zod'
import { redis } from '../fanout/channels.js'
import { publishEvent } from '../fanout/publisher.js'
import { insertEvent } from '../events/event.store.js'
import { isUserOnline } from '../presence/presence.service.js'
import { enqueueFallback } from '../fallback/fallback.queue.js'
import { createEvent } from '../events/event.model.js'
import { createLogger } from '../config/logger.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'publish-api' })

const PublishSchema = z.object({
  channel: z.string().min(1),
  payload: z.unknown(),
  targetUserId: z.string().optional()
})

export function createPublishApi(app: Router): void {
  app.post('/events', async (req, res) => {
    try {
      const body = PublishSchema.parse(req.body)
      const event = createEvent(body.channel, body.payload, body.targetUserId)

      const persisted = await insertEvent(event)
      await publishEvent(redis, persisted)

      const online = body.targetUserId ? await isUserOnline(redis, body.targetUserId) : true
      if (!online && body.targetUserId) {
        await enqueueFallback(body.targetUserId, persisted)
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
