import Redis from 'ioredis'
import { config } from '../config/index.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'bloom-filter' })
const redis = new Redis(config.redisUrl)

const BLOOM_KEY = 'events:bloom'
const BLOOM_CAPACITY = 100000
const BLOOM_ERROR_RATE = 0.001

export async function initBloomFilter(): Promise<void> {
  try {
    await redis.call('BF.ADD', BLOOM_KEY, 'init')
    logger.info({ capacity: BLOOM_CAPACITY, errorRate: BLOOM_ERROR_RATE }, 'Bloom filter initialized')
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Bloom filter not available, skipping')
  }
}

export async function isEventDuplicate(eventId: string): Promise<boolean> {
  try {
    const result = await redis.call('BF.EXISTS', BLOOM_KEY, eventId) as number
    return result === 1
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Bloom filter check failed, assuming not duplicate')
    return false
  }
}

export async function markEventSeen(eventId: string): Promise<void> {
  try {
    await redis.call('BF.ADD', BLOOM_KEY, eventId)
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Bloom filter mark failed')
  }
}

export async function getBloomFilterInfo(): Promise<any> {
  try {
    const info = await redis.call('BF.INFO', BLOOM_KEY)
    return info
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Bloom filter info failed')
    return null
  }
}
