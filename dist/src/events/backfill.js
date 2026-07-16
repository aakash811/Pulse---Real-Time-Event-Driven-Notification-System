"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.backfillEvents = backfillEvents;
const index_js_1 = require("../config/index.js");
const logger_js_1 = require("../config/logger.js");
const event_store_js_1 = require("./event.store.js");
const logger = (0, logger_js_1.createLogger)({ module: 'backfill' });
async function backfillEvents(connection, channel, lastEventId) {
    try {
        const events = await (0, event_store_js_1.getEventsSince)(channel, lastEventId, index_js_1.config.backfillMaxEvents);
        logger.info({ connectionId: connection.connectionId, channel, count: events.length }, 'Backfilling events');
        for (const event of events) {
            if (!connection.isOpen()) {
                logger.warn({ connectionId: connection.connectionId }, 'Connection closed during backfill');
                return;
            }
            connection.send({ type: 'backfill', event });
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (events.length > 0) {
            connection.send({ type: 'backfill_complete', lastEventId: events[events.length - 1].eventId });
        }
        else {
            connection.send({ type: 'backfill_complete', lastEventId });
        }
    }
    catch (err) {
        logger.error({ connectionId: connection.connectionId, err: err.message }, 'Backfill failed');
        connection.send({ type: 'backfill_error', message: 'Failed to backfill events' });
    }
}
//# sourceMappingURL=backfill.js.map