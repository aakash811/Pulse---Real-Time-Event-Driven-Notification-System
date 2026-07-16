"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = void 0;
exports.config = {
    port: parseInt(process.env.PORT || '3001', 10),
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
    postgresUrl: process.env.POSTGRES_URL || 'postgres://postgres:postgres@localhost:5432/pulse',
    jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-production',
    instanceId: process.env.INSTANCE_ID || `instance-${Math.random().toString(36).slice(2, 9)}`,
    heartbeatIntervalMs: parseInt(process.env.HEARTBEAT_INTERVAL_MS || '30000', 10),
    heartbeatTimeoutMs: parseInt(process.env.HEARTBEAT_TIMEOUT_MS || '60000', 10),
    backfillMaxEvents: parseInt(process.env.BACKFILL_MAX_EVENTS || '1000', 10),
    backfillMaxAgeMs: parseInt(process.env.BACKFILL_MAX_AGE_MS || '86400000', 10),
    bufferLimit: parseInt(process.env.BUFFER_LIMIT || '100', 10),
    presenceDebounceMs: parseInt(process.env.PRESENCE_DEBOUNCE_MS || '5000', 10),
    metricsPort: parseInt(process.env.METRICS_PORT || '9090', 10),
    logLevel: process.env.LOG_LEVEL || 'info'
};
//# sourceMappingURL=index.js.map