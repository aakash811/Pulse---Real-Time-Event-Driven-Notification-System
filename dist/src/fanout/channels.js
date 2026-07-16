"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.redis = void 0;
exports.getUserChannel = getUserChannel;
exports.getTopicChannel = getTopicChannel;
exports.getEventSeqKey = getEventSeqKey;
exports.getPresenceKey = getPresenceKey;
exports.getFallbackQueueKey = getFallbackQueueKey;
const ioredis_1 = __importDefault(require("ioredis"));
const index_js_1 = require("../config/index.js");
const logger_js_1 = require("../config/logger.js");
const logger = (0, logger_js_1.createLogger)({ module: 'redis' });
exports.redis = new ioredis_1.default(index_js_1.config.redisUrl, {
    maxRetriesPerRequest: 3,
    retryStrategy: (times) => {
        const delay = Math.min(100 * times, 2000);
        return delay;
    }
});
exports.redis.on('connect', () => {
    logger.info('Connected to Redis');
});
exports.redis.on('error', (err) => {
    logger.error({ err: err.message }, 'Redis error');
});
exports.redis.on('reconnecting', () => {
    logger.warn('Reconnecting to Redis');
});
function getUserChannel(userId) {
    return `user:${userId}`;
}
function getTopicChannel(topic) {
    return `topic:${topic}`;
}
function getEventSeqKey(channel) {
    return `events:seq:${channel}`;
}
function getPresenceKey(userId) {
    return `presence:${userId}`;
}
function getFallbackQueueKey() {
    return 'fallback:queue';
}
//# sourceMappingURL=channels.js.map