"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createWSServer = createWSServer;
const ws_1 = require("ws");
const node_http_1 = require("node:http");
const index_js_1 = require("../config/index.js");
const jwt_middleware_js_1 = require("../auth/jwt.middleware.js");
const registry_js_1 = require("./registry.js");
const connection_js_1 = require("./connection.js");
const logger_js_1 = require("../config/logger.js");
const prometheus_js_1 = require("../metrics/prometheus.js");
const logger = (0, logger_js_1.createLogger)({ module: 'ws-server' });
function createWSServer(httpServer) {
    const server = httpServer || (0, node_http_1.createServer)();
    const wss = new ws_1.WebSocketServer({
        server: server,
        path: '/ws'
    });
    wss.on('connection', (socket, req) => {
        const url = new URL(req.url || '/', 'http://localhost');
        let token = url.searchParams.get('token') || '';
        const finalizeAuth = () => {
            let userId = null;
            let closeCode = null;
            try {
                if (!token) {
                    throw new Error('Missing token');
                }
                const payload = (0, jwt_middleware_js_1.verifyJwt)(token);
                userId = payload.userId;
            }
            catch (err) {
                closeCode = 4001;
                logger.warn({ reason: err.message }, 'Auth failed');
            }
            if (!userId) {
                socket.close(closeCode || 4001, 'Authentication failed');
                return;
            }
            const connection = new connection_js_1.Connection(userId, socket);
            registry_js_1.registry.register(userId, connection);
            logger.info({ userId, connectionId: connection.connectionId, instanceId: index_js_1.config.instanceId }, 'Client connected');
            prometheus_js_1.metrics?.connectionsActive.inc();
            connection.startHeartbeat(index_js_1.config.heartbeatIntervalMs, index_js_1.config.heartbeatTimeoutMs, () => {
                logger.warn({ userId, connectionId: connection.connectionId }, 'Heartbeat timeout');
                registry_js_1.registry.unregister(userId, connection.connectionId);
                prometheus_js_1.metrics?.connectionsActive.dec();
            });
            socket.on('message', (data) => {
                try {
                    const message = JSON.parse(data.toString());
                    if (message.type === 'auth' && message.token) {
                        token = message.token;
                        const payload = (0, jwt_middleware_js_1.verifyJwt)(token);
                        const newUserId = payload.userId;
                        registry_js_1.registry.unregister(connection.userId, connection.connectionId);
                        registry_js_1.registry.register(newUserId, connection);
                        logger.info({ userId: newUserId, connectionId: connection.connectionId }, 'Late auth completed');
                        connection.send({ type: 'auth_ok', userId: newUserId });
                        return;
                    }
                    if (message.type === 'subscribe' && message.channel) {
                        connection.addChannel(message.channel);
                        connection.send({ type: 'subscribed', channel: message.channel });
                        return;
                    }
                    if (message.type === 'unsubscribe' && message.channel) {
                        connection.removeChannel(message.channel);
                        connection.send({ type: 'unsubscribed', channel: message.channel });
                        return;
                    }
                    connection.send({ type: 'ack', echo: message });
                }
                catch (err) {
                    logger.warn({ userId: connection.userId, connectionId: connection.connectionId, err: err.message }, 'Bad message');
                }
            });
            socket.on('close', () => {
                logger.info({ userId, connectionId: connection.connectionId }, 'Client disconnected');
                registry_js_1.registry.unregister(userId, connection.connectionId);
                prometheus_js_1.metrics?.connectionsActive.dec();
            });
            socket.on('error', (err) => {
                logger.error({ userId, connectionId: connection.connectionId, err: err.message }, 'Socket error');
                registry_js_1.registry.unregister(userId, connection.connectionId);
                prometheus_js_1.metrics?.connectionsActive.dec();
            });
            connection.send({ type: 'connected', connectionId: connection.connectionId, instanceId: index_js_1.config.instanceId });
        };
        finalizeAuth();
    });
    wss.on('error', (err) => {
        logger.error({ err: err.message }, 'WS server error');
    });
    return {
        wss,
        httpServer: server,
        close: () => new Promise((resolve) => {
            wss.close(() => resolve());
            server.close(() => resolve());
        })
    };
}
//# sourceMappingURL=server.js.map