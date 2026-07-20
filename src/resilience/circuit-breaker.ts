import { CircuitBreaker, CircuitBreakerOptions } from 'opossum'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'circuit-breaker' })

const defaultOptions: CircuitBreakerOptions = {
  timeout: 3000,
  errorThresholdPercentage: 50,
  resetTimeout: 10000,
  volumeThreshold: 10,
}

const breakers = new Map<string, CircuitBreaker<(...args: unknown[]) => unknown>>()

export function getCircuitBreaker(name: string, options: CircuitBreakerOptions = {}): CircuitBreaker<(...args: unknown[]) => unknown> {
  const existing = breakers.get(name)
  if (existing) {
    return existing
  }

  const noop = () => {}
  const breaker = new CircuitBreaker(noop as (...args: unknown[]) => unknown, { ...defaultOptions, ...options, name })

  breaker.on('open', () => {
    logger.error({ name }, 'Circuit breaker opened')
  })

  breaker.on('halfOpen', () => {
    logger.warn({ name }, 'Circuit breaker half-open')
  })

  breaker.on('close', () => {
    logger.info({ name }, 'Circuit breaker closed')
  })

  breakers.set(name, breaker)
  return breaker
}

export async function withCircuit<T>(
  name: string,
  fn: () => Promise<T>,
  options: CircuitBreakerOptions = {}
): Promise<T> {
  const breaker = getCircuitBreaker(name, options)
  try {
    const result = await breaker.fire(fn as (...args: unknown[]) => unknown)
    return result as T
  } catch (err) {
    logger.warn({ name, err: (err as Error).message }, 'Circuit breaker fallback')
    throw err
  }
}
