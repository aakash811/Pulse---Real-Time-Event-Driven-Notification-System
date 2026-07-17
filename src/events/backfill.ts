import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import { getEventsSince } from './event.store.js'
import type { ConnectionLike, Event } from '../types.js'

const logger = createLogger({ module: 'backfill' })

export async function backfillEvents(
  connection: ConnectionLike,
  channel: string,
  lastEventId: string
): Promise<void> {
  try {
    const { events, truncated } = await getEventsSince(channel, lastEventId, config.backfillMaxEvents)
    logger.info({ connectionId: connection.connectionId, channel, count: events.length, truncated }, 'Backfilling events')

    for (const event of events) {
      if (!connection.isOpen()) {
        logger.warn({ connectionId: connection.connectionId }, 'Connection closed during backfill')
        return
      }
      connection.send({ type: 'backfill', event })
      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    if (events.length > 0) {
      connection.send({
        type: 'backfill_complete',
        lastEventId: events[events.length - 1].eventId,
        truncated,
        oldestAvailableEventId: truncated ? events[0].eventId : undefined
      })
    } else {
      connection.send({ type: 'backfill_complete', lastEventId, truncated: false })
    }
  } catch (err) {
    logger.error({ connectionId: connection.connectionId, err: (err as Error).message }, 'Backfill failed')
    connection.send({ type: 'backfill_error', message: 'Failed to backfill events' })
  }
}
