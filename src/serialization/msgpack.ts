import msgpack from 'msgpack-lite'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'serialization' })

export function serializeEvent(event: unknown): Buffer {
  try {
    return msgpack.encode(event)
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Failed to serialize event with msgpack, falling back to JSON')
    return Buffer.from(JSON.stringify(event))
  }
}

export function deserializeEvent(data: Buffer | Uint8Array): unknown {
  try {
    return msgpack.decode(data)
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Failed to deserialize event with msgpack, falling back to JSON')
    return JSON.parse(data.toString())
  }
}

export function serializeEventToString(event: unknown): string {
  try {
    return msgpack.encode(event).toString('base64')
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Failed to serialize event with msgpack, falling back to JSON')
    return Buffer.from(JSON.stringify(event)).toString('base64')
  }
}

export function deserializeEventFromString(data: string): unknown {
  try {
    return msgpack.decode(Buffer.from(data, 'base64'))
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Failed to deserialize event with msgpack, falling back to JSON')
    return JSON.parse(Buffer.from(data, 'base64').toString())
  }
}
