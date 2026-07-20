declare module 'opossum' {
  export interface CircuitBreakerOptions {
    timeout?: number
    errorThresholdPercentage?: number
    resetTimeout?: number
    volumeThreshold?: number
    rollingCountBuckets?: number
    rollingCountTimeout?: number
    name?: string
  }

  export class CircuitBreaker<T extends (...args: unknown[]) => unknown> {
    constructor(fn: T, options?: CircuitBreakerOptions)
    fire(...args: Parameters<T>): ReturnType<T>
    on(event: string, listener: (...args: unknown[]) => void): void
    open(): boolean
    close(): boolean
    halfOpen(): boolean
  }
}
