import { Pool } from 'pg'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'event-store' })

const pool = new Pool({
  connectionString: config.postgresUrl,
  max: 10
})

pool.on('error', (err) => {
  logger.error({ err: err.message }, 'Postgres pool error')
})

export async function initEventStore(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      channel TEXT NOT NULL,
      event_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_events_channel_event_id ON events(channel, event_id)`)
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_events_channel_created_at ON events(channel, created_at)`)
  logger.info('Event store initialized')
}

export async function insertEvent(event: Omit<Event, 'createdAt'> & { createdAt?: Date }): Promise<Event> {
  const result = await pool.query(
    'INSERT INTO events (channel, event_id, payload, created_at) VALUES ($1, $2, $3, $4) RETURNING *',
    [event.channel, event.eventId, JSON.stringify(event.payload), event.createdAt || new Date()]
  )
  logger.debug({ eventId: event.eventId, channel: event.channel }, 'Event persisted')
  return {
    eventId: result.rows[0].event_id,
    channel: result.rows[0].channel,
    payload: result.rows[0].payload,
    createdAt: result.rows[0].created_at,
    targetUserId: event.targetUserId
  }
}

export async function getEventsSince(
  channel: string,
  lastEventId: string,
  limit: number = config.backfillMaxEvents
): Promise<Event[]> {
  const result = await pool.query(
    `SELECT * FROM events WHERE channel = $1 AND event_id > $2 ORDER BY event_id ASC LIMIT $3`,
    [channel, lastEventId, limit]
  )
  return result.rows.map((row) => ({
    eventId: row.event_id,
    channel: row.channel,
    payload: row.payload,
    createdAt: row.created_at,
    targetUserId: row.target_user_id
  }))
}

export async function getEventsSinceTimestamp(
  channel: string,
  since: Date,
  limit: number = config.backfillMaxEvents
): Promise<Event[]> {
  const result = await pool.query(
    `SELECT * FROM events WHERE channel = $1 AND created_at > $2 ORDER BY event_id ASC LIMIT $3`,
    [channel, since, limit]
  )
  return result.rows.map((row) => ({
    eventId: row.event_id,
    channel: row.channel,
    payload: row.payload,
    createdAt: row.created_at,
    targetUserId: row.target_user_id
  }))
}
