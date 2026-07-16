import { Pool } from 'pg'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'
import type { Event } from '../types.js'

const logger = createLogger({ module: 'fallback' })

const pool = new Pool({
  connectionString: config.postgresUrl,
  max: 10
})

export async function initFallbackQueue(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pending_notifications (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pending_user_status ON pending_notifications(user_id, status)`)
  logger.info('Fallback queue initialized')
}

export async function enqueueFallback(userId: string, event: Omit<Event, 'createdAt'>): Promise<void> {
  await pool.query(
    'INSERT INTO pending_notifications (user_id, event_id, payload, status) VALUES ($1, $2, $3, $4)',
    [userId, event.eventId, JSON.stringify(event.payload), 'pending']
  )
  logger.info({ userId, eventId: event.eventId }, 'Enqueued fallback notification')
}

export async function getPendingForUser(userId: string): Promise<any[]> {
  const result = await pool.query(
    'SELECT * FROM pending_notifications WHERE user_id = $1 AND status = $2 ORDER BY created_at ASC',
    [userId, 'pending']
  )
  return result.rows
}
