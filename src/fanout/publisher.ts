import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import { getUserChannel, getEventSeqKey, getTopicChannel } from './channels.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'publisher' })

export async function publishEvent(redis: Redis, event: Event): Promise<void> {
  const channel = getUserChannel(event.targetUserId || '')
  const seqKey = getEventSeqKey(channel)
  const message = JSON.stringify(event)

  try {
    const pipeline = redis.pipeline()
    pipeline.incr(seqKey)
    pipeline.publish(channel, message)
    pipeline.publish('pulse:all', message)
    await pipeline.exec()
    logger.debug({ eventId: event.eventId, channel }, 'Published event')
  } catch (err) {
    logger.error({ eventId: event.eventId, err: (err as Error).message }, 'Publish failed')
    throw err
  }
}

export async function publishToTopic(redis: Redis, topic: string, event: Event): Promise<void> {
  const channel = getTopicChannel(topic)
  const seqKey = getEventSeqKey(channel)
  const message = JSON.stringify(event)

  try {
    const pipeline = redis.pipeline()
    pipeline.incr(seqKey)
    pipeline.publish(channel, message)
    await pipeline.exec()
    logger.debug({ eventId: event.eventId, channel }, 'Published to topic')
  } catch (err) {
    logger.error({ eventId: event.eventId, err: (err as Error).message }, 'Topic publish failed')
    throw err
  }
}
