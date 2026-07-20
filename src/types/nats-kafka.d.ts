declare module 'nats' {
  export function connect(url: string): Promise<{
    publish: (subject: string, data: Uint8Array) => Promise<void>
    subscribe: (subject: string) => Promise<{ unsubscribe: () => void }>
    close: () => Promise<void>
  }>
}

declare module 'kafkajs' {
  export class Kafka {
    constructor(config: { brokers: string[] })
    producer(): {
      connect: () => Promise<void>
      send: (config: { topic: string; messages: Array<{ value: string }> }) => Promise<void>
      disconnect: () => Promise<void>
    }
  }
}
