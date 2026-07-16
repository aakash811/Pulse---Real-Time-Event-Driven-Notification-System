"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.subscribeToChannels = subscribeToChannels;
exports.subscribeToAllChannels = subscribeToAllChannels;
const registry_js_1 = require("../ws/registry.js");
const logger_js_1 = require("../config/logger.js");
const logger = (0, logger_js_1.createLogger)({ module: 'subscriber' });
function subscribeToChannels(redis, channels) {
    const subscriber = redis.duplicate();
    subscriber.on('connect', () => {
        logger.info({ channels }, 'Subscribed to channels');
    });
    subscriber.on('message', (channel, message) => {
        try {
            const event = JSON.parse(message);
            const connections = registry_js_1.registry.getConnections(event.targetUserId || '');
            if (connections.length === 0)
                return;
            connections.forEach((conn) => {
                conn.send(event);
            });
            logger.debug({ channel, eventId: event.eventId, targetUserId: event.targetUserId, deliveredTo: connections.length }, 'Delivered event');
        }
        catch (err) {
            logger.warn({ channel, err: err.message }, 'Failed to process message');
        }
    });
    channels.forEach((channel) => {
        subscriber.subscribe(channel).catch((err) => {
            logger.error({ channel, err: err.message }, 'Subscribe error');
        });
    });
}
async function subscribeToAllChannels(redis) {
    const subscriber = redis.duplicate();
    subscriber.on('message', (channel, message) => {
        if (channel !== 'pulse:all')
            return;
        try {
            const event = JSON.parse(message);
            const targetUserId = event.targetUserId;
            if (!targetUserId)
                return;
            const connections = registry_js_1.registry.getConnections(targetUserId);
            connections.forEach((conn) => {
                conn.send(event);
            });
            logger.debug({ eventId: event.eventId, targetUserId, deliveredTo: connections.length }, 'Delivered event');
        }
        catch (err) {
            logger.warn({ err: err.message }, 'Failed to process message');
        }
    });
    await subscriber.subscribe('pulse:all');
    logger.info('Subscribed to pulse:all');
}
//# sourceMappingURL=subscriber.js.map