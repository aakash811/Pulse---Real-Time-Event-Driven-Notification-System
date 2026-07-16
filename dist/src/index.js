"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const index_js_1 = require("./config/index.js");
const server_js_1 = require("./ws/server.js");
const heartbeat_js_1 = require("./ws/heartbeat.js");
const prometheus_js_1 = require("./metrics/prometheus.js");
const logger_js_1 = require("./config/logger.js");
const channels_js_1 = require("./fanout/channels.js");
const event_store_js_1 = require("./events/event.store.js");
const fallback_queue_js_1 = require("./fallback/fallback.queue.js");
const publish_route_js_1 = require("./api/publish.route.js");
const presence_api_js_1 = require("./presence/presence.api.js");
const subscriber_js_1 = require("./fanout/subscriber.js");
async function main() {
    logger_js_1.logger.info({
        instanceId: index_js_1.config.instanceId,
        port: index_js_1.config.port,
        redisUrl: index_js_1.config.redisUrl,
        postgresUrl: index_js_1.config.postgresUrl,
        heartbeatIntervalMs: index_js_1.config.heartbeatIntervalMs,
        heartbeatTimeoutMs: index_js_1.config.heartbeatTimeoutMs,
        bufferLimit: index_js_1.config.bufferLimit
    }, 'Starting Pulse instance');
    const app = (0, express_1.default)();
    app.use(express_1.default.json());
    (0, publish_route_js_1.createPublishApi)(app);
    (0, presence_api_js_1.createPresenceApi)(app);
    app.get('/health', (_req, res) => {
        res.json({ status: 'ok', instanceId: index_js_1.config.instanceId });
    });
    const httpServer = app.listen(index_js_1.config.port, () => {
        logger_js_1.logger.info({ port: index_js_1.config.port, instanceId: index_js_1.config.instanceId }, 'HTTP server listening');
    });
    const { wss, close } = (0, server_js_1.createWSServer)(httpServer);
    (0, heartbeat_js_1.startGlobalHeartbeatChecker)(index_js_1.config.heartbeatIntervalMs, index_js_1.config.heartbeatTimeoutMs);
    const metricsServer = (0, prometheus_js_1.initMetrics)();
    metricsServer.listen(index_js_1.config.metricsPort, () => {
        logger_js_1.logger.info({ port: index_js_1.config.metricsPort }, 'Metrics endpoint listening');
    });
    try {
        await (0, event_store_js_1.initEventStore)();
        await (0, fallback_queue_js_1.initFallbackQueue)();
        await (0, subscriber_js_1.subscribeToAllChannels)(channels_js_1.redis);
        logger_js_1.logger.info('All subsystems initialized');
    }
    catch (err) {
        logger_js_1.logger.error({ err: err.message }, 'Subsystem initialization failed');
    }
    const shutdown = async (signal) => {
        logger_js_1.logger.info({ signal }, 'Shutting down');
        await close();
        metricsServer.close();
        httpServer.close();
        process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
}
main().catch((err) => {
    logger_js_1.logger.error({ err: err.message, stack: err.stack }, 'Fatal error');
    process.exit(1);
});
//# sourceMappingURL=index.js.map