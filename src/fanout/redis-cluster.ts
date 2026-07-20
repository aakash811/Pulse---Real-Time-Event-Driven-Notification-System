import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'redis-cluster' })

let redisCluster: Redis | null = null

export function getRedisCluster(): Redis | null {
  const clusterUrls = process.env.REDIS_CLUSTER_URLS || process.env.REDIS_CLUSTER_NODES
  if (!clusterUrls) {
    return null
  }

  if (!redisCluster) {
    const nodes = clusterUrls.split(',').map((url) => {
      const [host, port] = url.trim().split(':')
      return { host, port: parseInt(port, 10) }
    })

    const clusterOptions: any = {
      scaleReads: 'slave',
      maxRetriesPerRequest: 3,
      retryStrategy: (times: number) => {
        const delay = Math.min(100 * times, 2000)
        return delay
      },
    }

    if (process.env.REDIS_TLS_ENABLED === 'true') {
      clusterOptions.tls = {
        rejectUnauthorized: process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false',
        ca: process.env.REDIS_TLS_CA ? [process.env.REDIS_TLS_CA] : undefined,
        cert: process.env.REDIS_TLS_CERT,
        key: process.env.REDIS_TLS_KEY,
      }
    }

    if (process.env.REDIS_CLUSTER_PASSWORD) {
      clusterOptions.password = process.env.REDIS_CLUSTER_PASSWORD
    }

    redisCluster = new Redis.Cluster(nodes, clusterOptions) as unknown as Redis

    redisCluster.on('connect', () => {
      logger.info('Connected to Redis Cluster')
    })

    redisCluster.on('error', (err) => {
      logger.error({ err: (err as Error).message }, 'Redis Cluster error')
    })

    redisCluster.on('reconnecting', () => {
      logger.warn('Reconnecting to Redis Cluster')
    })

    logger.info({ nodes: nodes.length }, 'Redis Cluster initialized')
  }

  return redisCluster
}

export function isRedisClusterEnabled(): boolean {
  return !!process.env.REDIS_CLUSTER_URLS || !!process.env.REDIS_CLUSTER_NODES
}
