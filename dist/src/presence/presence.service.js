"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setUserOnline = setUserOnline;
exports.setUserOffline = setUserOffline;
exports.isUserOnline = isUserOnline;
exports.getConnectionCount = getConnectionCount;
exports.refreshPresence = refreshPresence;
const index_js_1 = require("../config/index.js");
const logger_js_1 = require("../config/logger.js");
const channels_js_1 = require("../fanout/channels.js");
const logger = (0, logger_js_1.createLogger)({ module: 'presence' });
async function setUserOnline(redis, userId) {
    const key = (0, channels_js_1.getPresenceKey)(userId);
    const count = await redis.incr(key);
    await redis.expire(key, Math.ceil(index_js_1.config.heartbeatTimeoutMs / 1000) + 5);
    if (count === 1) {
        logger.info({ userId }, 'User came online');
        await publishPresenceChange(redis, userId, true);
    }
    return count;
}
async function setUserOffline(redis, userId) {
    const key = (0, channels_js_1.getPresenceKey)(userId);
    const count = await redis.decr(key);
    if (count <= 0) {
        await redis.del(key);
        logger.info({ userId }, 'User went offline');
        await publishPresenceChange(redis, userId, false);
        return true;
    }
    return false;
}
async function isUserOnline(redis, userId) {
    const key = (0, channels_js_1.getPresenceKey)(userId);
    const exists = await redis.exists(key);
    return exists === 1;
}
async function getConnectionCount(redis, userId) {
    const key = (0, channels_js_1.getPresenceKey)(userId);
    const count = await redis.get(key);
    return count ? parseInt(count, 10) : 0;
}
async function refreshPresence(redis, userId) {
    const key = (0, channels_js_1.getPresenceKey)(userId);
    await redis.expire(key, Math.ceil(index_js_1.config.heartbeatTimeoutMs / 1000) + 5);
}
async function publishPresenceChange(redis, userId, online) {
    const event = { type: 'presence_change', userId, online, timestamp: new Date().toISOString() };
    await redis.publish('presence:changes', JSON.stringify(event));
    logger.debug({ userId, online }, 'Published presence change');
}
//# sourceMappingURL=presence.service.js.map