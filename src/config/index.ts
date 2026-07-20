function requireEnv(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  port: parseInt(process.env.PORT || "3001", 10),
  redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
  postgresUrl: requireEnv("POSTGRES_URL", process.env.POSTGRES_URL),
  postgresReadUrl: process.env.POSTGRES_READ_URL,
  jwtSecret: requireEnv("JWT_SECRET", process.env.JWT_SECRET),
  instanceId:
    process.env.INSTANCE_ID ||
    `instance-${Math.random().toString(36).slice(2, 9)}`,
  heartbeatIntervalMs: parseInt(
    process.env.HEARTBEAT_INTERVAL_MS || "30000",
    10,
  ),
  heartbeatTimeoutMs: parseInt(process.env.HEARTBEAT_TIMEOUT_MS || "60000", 10),
  backfillMaxEvents: parseInt(process.env.BACKFILL_MAX_EVENTS || "1000", 10),
  bufferLimit: parseInt(process.env.BUFFER_LIMIT || "100", 10),
  skipWsAuth: process.env.SKIP_WS_AUTH === "true" && process.env.NODE_ENV !== 'production',
  redisTlsEnabled: process.env.REDIS_TLS_ENABLED === 'true',
  redisClusterEnabled: !!process.env.REDIS_CLUSTER_URLS || !!process.env.REDIS_CLUSTER_NODES,
  eventSigningEnabled: process.env.EVENT_SIGNING_ENABLED === 'true',
  otelEnabled: process.env.OTEL_ENABLED === 'true',
  adminWsEnabled: process.env.ADMIN_WS_ENABLED !== 'false',
  postgresTlsEnabled: process.env.POSTGRES_TLS_ENABLED === 'true',
} as const;

if (config.skipWsAuth) {
  console.warn('SKIP_WS_AUTH is enabled. WebSocket authentication is bypassed. Do not use in production.')
}
