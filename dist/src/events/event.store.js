"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.initEventStore = initEventStore;
exports.insertEvent = insertEvent;
exports.getEventsSince = getEventsSince;
exports.getEventsSinceTimestamp = getEventsSinceTimestamp;
const pg_1 = require("pg");
const index_js_1 = require("../config/index.js");
const logger_js_1 = require("../config/logger.js");
const logger = (0, logger_js_1.createLogger)({ module: 'event-store' });
const pool = new pg_1.Pool({
    connectionString: index_js_1.config.postgresUrl,
    max: 10
});
pool.on('error', (err) => {
    logger.error({ err: err.message }, 'Postgres pool error');
});
async function initEventStore() {
    await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      channel TEXT NOT NULL,
      event_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_events_channel_event_id ON events(channel, event_id)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_events_channel_created_at ON events(channel, created_at)`);
    logger.info('Event store initialized');
}
async function insertEvent(event) {
    const result = await pool.query('INSERT INTO events (channel, event_id, payload, created_at) VALUES ($1, $2, $3, $4) RETURNING *', [event.channel, event.eventId, JSON.stringify(event.payload), event.createdAt || new Date()]);
    logger.debug({ eventId: event.eventId, channel: event.channel }, 'Event persisted');
    return {
        eventId: result.rows[0].event_id,
        channel: result.rows[0].channel,
        payload: result.rows[0].payload,
        createdAt: result.rows[0].created_at,
        targetUserId: event.targetUserId
    };
}
async function getEventsSince(channel, lastEventId, limit = index_js_1.config.backfillMaxEvents) {
    const result = await pool.query(`SELECT * FROM events WHERE channel = $1 AND event_id > $2 ORDER BY event_id ASC LIMIT $3`, [channel, lastEventId, limit]);
    return result.rows.map((row) => ({
        eventId: row.event_id,
        channel: row.channel,
        payload: row.payload,
        createdAt: row.created_at,
        targetUserId: row.target_user_id
    }));
}
async function getEventsSinceTimestamp(channel, since, limit = index_js_1.config.backfillMaxEvents) {
    const result = await pool.query(`SELECT * FROM events WHERE channel = $1 AND created_at > $2 ORDER BY event_id ASC LIMIT $3`, [channel, since, limit]);
    return result.rows.map((row) => ({
        eventId: row.event_id,
        channel: row.channel,
        payload: row.payload,
        createdAt: row.created_at,
        targetUserId: row.target_user_id
    }));
}
//# sourceMappingURL=event.store.js.map