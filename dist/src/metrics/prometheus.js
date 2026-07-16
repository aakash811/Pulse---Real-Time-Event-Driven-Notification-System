"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.metrics = void 0;
exports.initMetrics = initMetrics;
const node_http_1 = __importDefault(require("node:http"));
const logger_js_1 = require("../config/logger.js");
const prom_client_1 = __importDefault(require("prom-client"));
const logger = (0, logger_js_1.createLogger)({ module: 'metrics' });
exports.metrics = {
    connectionsActive: new prom_client_1.default.Gauge({
        name: 'ws_connections_active',
        help: 'Active WebSocket connections',
        labelNames: ['instance_id']
    }),
    connectionsTotal: new prom_client_1.default.Counter({
        name: 'ws_connections_total',
        help: 'Total WebSocket connections opened'
    }),
    eventsPublished: new prom_client_1.default.Counter({
        name: 'events_published_total',
        help: 'Total events published',
        labelNames: ['channel']
    }),
    eventsDelivered: new prom_client_1.default.Counter({
        name: 'events_delivered_total',
        help: 'Total events delivered to clients',
        labelNames: ['channel']
    }),
    eventsDropped: new prom_client_1.default.Counter({
        name: 'events_dropped_total',
        help: 'Total events dropped due to backpressure',
        labelNames: ['reason']
    }),
    deliveryLatency: new prom_client_1.default.Histogram({
        name: 'event_delivery_latency_seconds',
        help: 'Event delivery latency in seconds',
        labelNames: ['channel'],
        buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1]
    }),
    presenceOnlineUsers: new prom_client_1.default.Gauge({
        name: 'presence_online_users',
        help: 'Number of users currently online'
    }),
    fallbackQueueDepth: new prom_client_1.default.Gauge({
        name: 'fallback_queue_depth',
        help: 'Number of pending fallback notifications'
    })
};
prom_client_1.default.collectDefaultMetrics();
function initMetrics() {
    const server = node_http_1.default.createServer(async (req, res) => {
        if (req.url === '/metrics') {
            res.setHeader('Content-Type', prom_client_1.default.register.contentType);
            res.end(await prom_client_1.default.register.metrics());
            return;
        }
        res.writeHead(404);
        res.end('Not found');
    });
    return server;
}
//# sourceMappingURL=prometheus.js.map