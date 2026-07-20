import { Pool } from 'pg'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import { getReadPool } from './read-replica.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'event-store' })

const pool = new Pool({
  connectionString: config.postgresUrl,
  max: 10,
  ssl: config.postgresTlsEnabled ? { rejectUnauthorized: false } : undefined,
})

pool.on('error', (err) => {
  logger.error({ err: err.message }, 'Postgres pool error')
})

async function warmupPool(): Promise<void> {
  try {
    const client = await pool.connect()
    await client.query('SELECT 1')
    client.release()
    logger.info('Postgres pool warmed up')
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Postgres pool warmup failed')
  }
}

warmupPool().catch(() => {})

export { pool }

function rowToEvent(row: Record<string, unknown>, fallbackTargetUserId?: string): Event {
  return {
    eventId: row.event_id as string,
    channel: row.channel as string,
    payload: row.payload,
    createdAt: row.created_at as Date,
    targetUserId: (row.target_user_id as string) || fallbackTargetUserId
  }
}

export async function initEventStore(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      channel TEXT NOT NULL,
      event_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      target_user_id TEXT
    )
  `)
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_events_channel_event_id ON events(channel, event_id)`)
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_events_channel_created_at ON events(channel, created_at)`)
  logger.info('Event store initialized')
}

export async function insertEvent(event: Omit<Event, 'createdAt'> & { createdAt?: Date }): Promise<Event> {
  const result = await pool.query(
    'INSERT INTO events (channel, event_id, payload, created_at, target_user_id) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [event.channel, event.eventId, JSON.stringify(event.payload), event.createdAt || new Date(), event.targetUserId || null]
  )
  logger.debug({ eventId: event.eventId, channel: event.channel }, 'Event persisted')
  return rowToEvent(result.rows[0])
}

export async function getEventsSince(
  channel: string,
  lastEventId: string,
  limit: number = config.backfillMaxEvents
): Promise<{ events: Event[]; truncated: boolean }> {
  const readPool = getReadPool()
  const targetPool = readPool || pool

  const result = await targetPool.query(
    `SELECT * FROM events WHERE channel = $1 AND event_id > $2 ORDER BY event_id ASC LIMIT $3`,
    [channel, lastEventId, limit + 1]
  )
  const truncated = result.rows.length > limit
  const events = truncated ? result.rows.slice(0, limit).map((row) => rowToEvent(row)) : result.rows.map((row) => rowToEvent(row))
  return { events, truncated }
}

