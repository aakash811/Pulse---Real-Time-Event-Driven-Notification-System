import { Pool } from 'pg'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'read-replica-pool' })

let readPool: Pool | null = null

export function getReadPool(): Pool | null {
  const readUrl = process.env.POSTGRES_READ_URL || process.env.POSTGRES_READ_REPLICA_URL
  if (!readUrl) {
    return null
  }

  if (!readPool) {
    readPool = new Pool({
      connectionString: readUrl,
      max: parseInt(process.env.POSTGRES_READ_POOL_MAX || '5', 10),
    })

    readPool.on('error', (err) => {
      logger.error({ err: err.message }, 'Read replica pool error')
    })

    logger.info('Read replica pool initialized')
  }

  return readPool
}

export async function withReadReplica<T>(fn: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = getReadPool()
  if (!pool) {
    throw new Error('No read replica configured. Set POSTGRES_READ_URL environment variable.')
  }
  return fn(pool)
}
