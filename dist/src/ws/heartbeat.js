"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startGlobalHeartbeatChecker = startGlobalHeartbeatChecker;
const logger_js_1 = require("../config/logger.js");
const registry_js_1 = require("./registry.js");
const logger = (0, logger_js_1.createLogger)({ module: 'heartbeat' });
function startGlobalHeartbeatChecker(intervalMs, timeoutMs) {
    return setInterval(() => {
        const now = Date.now();
        registry_js_1.registry.getAll().forEach((connections, userId) => {
            const stale = [];
            connections.forEach((conn) => {
                if (now - conn.lastPongAt > timeoutMs) {
                    stale.push(conn.connectionId);
                }
            });
            stale.forEach((connectionId) => {
                logger.warn({ userId, connectionId, reason: 'heartbeat_timeout' }, 'Closing stale connection');
                registry_js_1.registry.unregister(userId, connectionId);
            });
        });
    }, intervalMs);
}
//# sourceMappingURL=heartbeat.js.map