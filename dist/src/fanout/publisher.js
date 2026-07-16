"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.publishEvent = publishEvent;
exports.publishToTopic = publishToTopic;
const logger_js_1 = require("../config/logger.js");
const channels_js_1 = require("./channels.js");
const logger = (0, logger_js_1.createLogger)({ module: 'publisher' });
async function publishEvent(redis, event) {
    const channel = (0, channels_js_1.getUserChannel)(event.targetUserId || '');
    const seqKey = (0, channels_js_1.getEventSeqKey)(channel);
    const message = JSON.stringify(event);
    try {
        const pipeline = redis.pipeline();
        pipeline.incr(seqKey);
        pipeline.publish(channel, message);
        pipeline.publish('pulse:all', message);
        await pipeline.exec();
        logger.debug({ eventId: event.eventId, channel }, 'Published event');
    }
    catch (err) {
        logger.error({ eventId: event.eventId, err: err.message }, 'Publish failed');
        throw err;
    }
}
async function publishToTopic(redis, topic, event) {
    const channel = (0, channels_js_1.getTopicChannel)(topic);
    const seqKey = (0, channels_js_1.getEventSeqKey)(channel);
    const message = JSON.stringify(event);
    try {
        const pipeline = redis.pipeline();
        pipeline.incr(seqKey);
        pipeline.publish(channel, message);
        await pipeline.exec();
        logger.debug({ eventId: event.eventId, channel }, 'Published to topic');
    }
    catch (err) {
        logger.error({ eventId: event.eventId, err: err.message }, 'Topic publish failed');
        throw err;
    }
}
//# sourceMappingURL=publisher.js.map