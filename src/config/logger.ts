import pino from 'pino'

export const logger = pino({
  level: process.env.LOG_LEVEL || 'info'
})

export function createLogger(bindings: Record<string, unknown>) {
  return logger.child(bindings)
}
