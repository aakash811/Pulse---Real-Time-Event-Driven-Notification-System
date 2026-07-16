"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.initFallbackQueue = initFallbackQueue;
exports.enqueueFallback = enqueueFallback;
exports.getPendingForUser = getPendingForUser;
const pg_1 = require("pg");
const index_js_1 = require("../config/index.js");
const logger_js_1 = require("../config/logger.js");
const logger = (0, logger_js_1.createLogger)({ module: 'fallback' });
const pool = new pg_1.Pool({
    connectionString: index_js_1.config.postgresUrl,
    max: 10
});
async function initFallbackQueue() {
    await pool.query(`
    CREATE TABLE IF NOT EXISTS pending_notifications (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_pending_user_status ON pending_notifications(user_id, status)`);
    logger.info('Fallback queue initialized');
}
async function enqueueFallback(userId, event) {
    await pool.query('INSERT INTO pending_notifications (user_id, event_id, payload, status) VALUES ($1, $2, $3, $4)', [userId, event.eventId, JSON.stringify(event.payload), 'pending']);
    logger.info({ userId, eventId: event.eventId }, 'Enqueued fallback notification');
}
async function getPendingForUser(userId) {
    const result = await pool.query('SELECT * FROM pending_notifications WHERE user_id = $1 AND status = $2 ORDER BY created_at ASC', [userId, 'pending']);
    return result.rows;
}
//# sourceMappingURL=fallback.queue.js.map