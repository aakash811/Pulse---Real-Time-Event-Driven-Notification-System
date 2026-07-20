import { Pool } from "pg";
import { config } from "../config/index.js";
import { createLogger } from "../config/logger.js";
import type { Event } from "../types.js";
import { metrics } from '../metrics/prometheus.js';

const logger = createLogger({ module: "fallback" });

const pool = new Pool({
  connectionString: config.postgresUrl,
  max: 10,
});

export async function initFallbackQueue(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pending_notifications (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_pending_user_status ON pending_notifications(user_id, status)`,
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_pending_status_created ON pending_notifications(status, created_at)`,
  );
  logger.info("Fallback queue initialized");
}

export async function enqueueFallback(
  userId: string,
  event: Omit<Event, "createdAt">,
): Promise<void> {
  await pool.query(
    "INSERT INTO pending_notifications (user_id, event_id, payload, status) VALUES ($1, $2, $3, $4)",
    [userId, event.eventId, JSON.stringify(event.payload), "pending"],
  );
  logger.info(
    { userId, eventId: event.eventId },
    "Enqueued fallback notification",
  );
  metrics?.fallbackQueueDepth.inc();
}

export async function markFallbackDelivered(eventId: string): Promise<void> {
  await pool.query(
    "UPDATE pending_notifications SET status = 'delivered', updated_at = now() WHERE event_id = $1",
    [eventId],
  );
  logger.debug({ eventId }, "Fallback marked delivered");
  metrics?.fallbackQueueDepth.dec();
}

export async function markFallbackFailed(eventId: string, error: string): Promise<void> {
  await pool.query(
    "UPDATE pending_notifications SET status = 'failed', last_error = $2, retry_count = retry_count + 1, updated_at = now() WHERE event_id = $1",
    [eventId, error],
  );
  logger.warn({ eventId, error }, "Fallback marked failed");
}

export async function getPendingFallbacks(limit = 100): Promise<any[]> {
  const result = await pool.query(
    "SELECT * FROM pending_notifications WHERE status = 'pending' ORDER BY created_at ASC LIMIT $1",
    [limit],
  );
  return result.rows;
}
