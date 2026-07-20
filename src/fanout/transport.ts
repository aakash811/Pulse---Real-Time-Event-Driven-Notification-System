export interface Message {
  type: string
  eventId?: string
  channel?: string
  payload?: unknown
  createdAt?: string
  targetUserId?: string
}

export interface FanOutTransport {
  publish(channel: string, message: Message): Promise<void>
  subscribe(channel: string): Promise<void>
  unsubscribe(channel: string): Promise<void>
  connect(): Promise<void>
  disconnect(): Promise<void>
  isConnected(): boolean
}

export interface RedisFanOutTransport extends FanOutTransport {
  getType(): 'redis'
}

export interface NATSFanOutTransport extends FanOutTransport {
  getType(): 'nats'
}

export interface KafkaFanOutTransport extends FanOutTransport {
  getType(): 'kafka'
}

export type TransportType = 'redis' | 'nats' | 'kafka'

export function createFanOutTransport(type: TransportType, connectionString: string): FanOutTransport {
  switch (type) {
    case 'redis':
      return new RedisFanOutTransportImpl(connectionString)
    case 'nats':
      return new NATSFanOutTransportImpl(connectionString)
    case 'kafka':
      return new KafkaFanOutTransportImpl(connectionString)
    default:
      throw new Error(`Unsupported transport type: ${type}`)
  }
}

class RedisFanOutTransportImpl implements RedisFanOutTransport {
  private redis: unknown = null

  constructor(private connectionString: string) {}

  async connect(): Promise<void> {
    const { redis } = await import('../fanout/channels.js')
    this.redis = redis
  }

  async publish(channel: string, message: Message): Promise<void> {
    const redis = this.redis as { publish: (channel: string, message: string) => Promise<void> }
    await redis.publish(channel, JSON.stringify(message))
  }

  async subscribe(channel: string): Promise<void> {
    const redis = this.redis as { subscribe: (channel: string) => Promise<void> }
    await redis.subscribe(channel)
  }

  async unsubscribe(channel: string): Promise<void> {
    const redis = this.redis as { unsubscribe: (channel: string) => Promise<void> }
    await redis.unsubscribe(channel)
  }

  async disconnect(): Promise<void> {
    const redis = this.redis as { quit: () => Promise<void> }
    await redis.quit()
  }

  isConnected(): boolean {
    return this.redis !== null
  }

  getType(): 'redis' {
    return 'redis'
  }
}

class NATSFanOutTransportImpl implements NATSFanOutTransport {
  private nc: unknown = null

  constructor(private connectionString: string) {}

  async connect(): Promise<void> {
    const { connect } = await import('nats')
    this.nc = await connect(this.connectionString)
  }

  async publish(channel: string, message: Message): Promise<void> {
    const nc = this.nc as { publish: (subject: string, data: Uint8Array) => Promise<void> }
    await nc.publish(channel, Buffer.from(JSON.stringify(message)))
  }

  async subscribe(channel: string): Promise<void> {
    const nc = this.nc as { subscribe: (subject: string) => Promise<{ unsubscribe: () => void }> }
    await nc.subscribe(channel)
  }

  async unsubscribe(channel: string): Promise<void> {
    // NATS subscriptions are managed differently; this is a placeholder
  }

  async disconnect(): Promise<void> {
    const nc = this.nc as { close: () => Promise<void> }
    await nc.close()
  }

  isConnected(): boolean {
    return this.nc !== null
  }

  getType(): 'nats' {
    return 'nats'
  }
}

class KafkaFanOutTransportImpl implements KafkaFanOutTransport {
  private producer: { send: (config: { topic: string; messages: Array<{ value: string }> }) => Promise<void>; connect: () => Promise<void>; disconnect: () => Promise<void> } | null = null

  constructor(private connectionString: string) {}

  async connect(): Promise<void> {
    const { Kafka } = await import('kafkajs')
    const kafka = new Kafka({ brokers: [this.connectionString] })
    this.producer = kafka.producer()
    await this.producer.connect()
  }

  async publish(channel: string, message: Message): Promise<void> {
    const producer = this.producer
    if (!producer) {
      throw new Error('Kafka producer not connected')
    }
    await producer.send({ topic: channel, messages: [{ value: JSON.stringify(message) }] })
  }

  async subscribe(channel: string): Promise<void> {
    // Kafka consumer management is separate from producer
  }

  async unsubscribe(channel: string): Promise<void> {
    // Kafka consumer management is separate from producer
  }

  async disconnect(): Promise<void> {
    const producer = this.producer
    if (producer) {
      await producer.disconnect()
    }
  }

  isConnected(): boolean {
    return this.producer !== null
  }

  getType(): 'kafka' {
    return 'kafka'
  }
}
