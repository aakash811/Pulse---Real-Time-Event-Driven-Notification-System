import { Pool } from 'pg'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'replay-cli' })

export interface ReplayOptions {
  channel: string
  since?: string
  until?: string
  limit?: number
  dryRun?: boolean
  targetUserId?: string
  sinceTimestamp?: string
  sinceOffset?: number
}

export async function replayEvents(options: ReplayOptions): Promise<void> {
  const pool = new Pool({
    connectionString: config.postgresUrl,
    max: 5,
  })

  try {
    let query = 'SELECT * FROM events WHERE channel = $1'
    const params: unknown[] = [options.channel]

    if (options.since) {
      query += ' AND event_id > $' + (params.length + 1)
      params.push(options.since)
    }

    if (options.sinceTimestamp) {
      query += ' AND created_at >= $' + (params.length + 1)
      params.push(options.sinceTimestamp)
    }

    if (options.until) {
      query += ' AND event_id <= $' + (params.length + 1)
      params.push(options.until)
    }

    if (options.sinceOffset) {
      query += ' AND id > $' + (params.length + 1)
      params.push(options.sinceOffset)
    }

    query += ' ORDER BY event_id ASC'

    if (options.limit) {
      query += ' LIMIT $' + (params.length + 1)
      params.push(options.limit)
    }

    const result = await pool.query(query, params)
    const events = result.rows

    logger.info({ count: events.length, channel: options.channel }, 'Replaying events')

    for (const row of events) {
      const event = {
        eventId: row.event_id,
        channel: row.channel,
        payload: row.payload,
        createdAt: row.created_at,
        targetUserId: row.target_user_id,
      }

      if (options.dryRun) {
        console.log(`[DRY RUN] Would replay: ${event.eventId}`)
      } else {
        console.log(`Replaying: ${event.eventId}`)
      }
    }

    logger.info({ count: events.length }, 'Replay completed')
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Replay failed')
    throw err
  } finally {
    await pool.end()
  }
}

export function printReplayHelp(): void {
  console.log(`
Usage: pulse-replay [options]

Options:
  --channel <channel>           Channel to replay events from (required)
  --since <eventId>             Start from this event ID (exclusive)
  --until <eventId>             End at this event ID (inclusive)
  --since-timestamp <ISO>       Start from this timestamp (ISO 8601)
  --since-offset <number>       Start from this row offset/ID
  --limit <number>              Maximum number of events to replay
  --dry-run                     Print events without actually replaying
  --target-user-id <userId>     Target user ID for user events
  --help                        Show this help message

Examples:
  pulse-replay --channel user:user123 --limit 100
  pulse-replay --channel topic:orders --since evt:123 --dry-run
  pulse-replay --channel user:user123 --since-timestamp 2024-01-01T00:00:00Z
  pulse-replay --channel user:user123 --since-offset 5000
`)
}
