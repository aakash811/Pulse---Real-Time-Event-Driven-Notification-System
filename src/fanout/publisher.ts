import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import { getUserChannel, getTopicChannel, getEventSeqKey } from './channels.js'
import { metrics } from '../metrics/prometheus.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'publisher' })

const NEXT_SEQ_SCRIPT = `
  local seq = redis.call('INCR', KEYS[1])
  return seq
`

export async function getNextEventSeq(redis: Redis, channel: string): Promise<number> {
  const seqKey = getEventSeqKey(channel)
  const result = await redis.eval(NEXT_SEQ_SCRIPT, 1, seqKey)
  return result as number
}

export async function publishEvent(redis: Redis, event: Event): Promise<void> {
  const message = JSON.stringify(event)
  const pipeline = redis.pipeline()

  if (event.targetUserId) {
    const userChannel = getUserChannel(event.targetUserId)
    pipeline.publish(userChannel, message)
    pipeline.publish('pulse:all', message)
  } else {
    pipeline.publish(event.channel, message)
  }

  try {
    await pipeline.exec()
    metrics?.eventsPublished.inc({ channel: event.channel })
    logger.debug({ eventId: event.eventId, channel: event.channel }, 'Published event')
  } catch (err) {
    logger.error({ eventId: event.eventId, err: (err as Error).message }, 'Publish failed')
    throw err
  }
}
