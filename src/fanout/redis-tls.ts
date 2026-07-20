import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'redis-tls' })

export function createRedisClient(): Redis {
  const isCluster = process.env.REDIS_CLUSTER_URLS || process.env.REDIS_CLUSTER_NODES
  const tlsEnabled = process.env.REDIS_TLS_ENABLED === 'true'

  const commonOptions = {
    maxRetriesPerRequest: 3,
    retryStrategy: (times: number) => {
      const delay = Math.min(100 * times, 2000)
      return delay
    },
    tls: tlsEnabled
      ? {
          rejectUnauthorized: process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false',
          ca: process.env.REDIS_TLS_CA ? [process.env.REDIS_TLS_CA] : undefined,
          cert: process.env.REDIS_TLS_CERT,
          key: process.env.REDIS_TLS_KEY,
        }
      : undefined,
  }

  if (isCluster) {
    const nodes = (process.env.REDIS_CLUSTER_URLS || process.env.REDIS_CLUSTER_NODES)!
      .split(',')
      .map((url) => {
        const [host, port] = url.trim().split(':')
        return { host, port: parseInt(port, 10) }
      })

    return new Redis.Cluster(nodes, {
      redisOptions: {
        ...commonOptions,
        password: process.env.REDIS_CLUSTER_PASSWORD,
      },
      scaleReads: 'slave',
    }) as unknown as Redis
  }

  return new Redis({
    ...commonOptions,
    host: process.env.REDIS_HOST || new URL(config.redisUrl).hostname,
    port: parseInt(process.env.REDIS_PORT || new URL(config.redisUrl).port || '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB || '0', 10),
    tls: commonOptions.tls,
  })
}

export function isTLSEnabled(): boolean {
  return process.env.REDIS_TLS_ENABLED === 'true'
}
