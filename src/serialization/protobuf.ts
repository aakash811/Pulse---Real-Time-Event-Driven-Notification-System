import protobuf from 'protobufjs'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'protobuf' })

let EventMessage: any = null

async function initProtobuf(): Promise<void> {
  try {
    const root = protobuf.Root.fromJSON({
      nested: {
        EventMessage: {
          fields: {
            eventId: { type: 'string', id: 1 },
            channel: { type: 'string', id: 2 },
            payload: { type: 'bytes', id: 3 },
            createdAt: { type: 'string', id: 4 },
            targetUserId: { type: 'string', id: 5 },
          },
        },
      },
    })

    EventMessage = root.lookupType('EventMessage')
    logger.info('Protobuf serializer initialized')
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Protobuf initialization failed')
  }
}

initProtobuf().catch(() => {})

export function serializeEventProtobuf(event: unknown): Buffer | null {
  if (!EventMessage) {
    return null
  }

  try {
    const payload = JSON.stringify(event)
    const message = EventMessage.create({
      eventId: (event as any).eventId,
      channel: (event as any).channel,
      payload: Buffer.from(payload),
      createdAt: (event as any).createdAt?.toISOString?.() || new Date().toISOString(),
      targetUserId: (event as any).targetUserId,
    })
    return EventMessage.encode(message).finish() as Buffer
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Protobuf serialization failed')
    return null
  }
}

export function deserializeEventProtobuf(buffer: Buffer): unknown | null {
  if (!EventMessage) {
    return null
  }

  try {
    const message = EventMessage.decode(buffer)
    return {
      eventId: message.eventId,
      channel: message.channel,
      payload: JSON.parse(message.payload?.toString() || '{}'),
      createdAt: message.createdAt,
      targetUserId: message.targetUserId,
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Protobuf deserialization failed')
    return null
  }
}
