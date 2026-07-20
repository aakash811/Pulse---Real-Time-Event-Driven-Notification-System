export type ConnectionState = 'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED'

export interface BackpressureSignal {
  type: 'throttle' | 'drop' | 'buffer_full'
  bufferUsage: number
  bufferLimit: number
  timestamp: number
}

export interface AdminSnapshot {
  totalInstances: number
  totalConnections: number
  instances: Array<{
    instanceId: string
    connections: number
    uniqueUsers: number
  }>
  metrics: Record<string, unknown>
  timestamp: number
}
