import { z } from 'zod'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'schema-registry' })

interface SchemaEntry {
  version: number
  schema: z.ZodSchema
}

const schemas = new Map<string, SchemaEntry>()

export function registerSchema(channel: string, schema: z.ZodSchema, version = 1): void {
  const existing = schemas.get(channel)
  if (existing && existing.version >= version) {
    logger.warn({ channel, version }, 'Schema version already registered or higher')
    return
  }

  schemas.set(channel, { version, schema })
  logger.info({ channel, version, schema: schema.constructor.name }, 'Schema registered')
}

export function getSchema(channel: string): { schema: z.ZodSchema; version: number } | undefined {
  const entry = schemas.get(channel)
  if (!entry) {
    return undefined
  }
  return { schema: entry.schema, version: entry.version }
}

export function validateEvent(channel: string, payload: unknown, targetVersion?: number): { valid: boolean; error?: string; version?: number } {
  const entry = schemas.get(channel)
  if (!entry) {
    return { valid: true }
  }

  if (targetVersion && targetVersion !== entry.version) {
    return { valid: false, error: `Schema version mismatch: expected ${targetVersion}, found ${entry.version}`, version: entry.version }
  }

  try {
    entry.schema.parse(payload)
    return { valid: true, version: entry.version }
  } catch (err) {
    if (err instanceof z.ZodError) {
      return { valid: false, error: JSON.stringify(err.errors), version: entry.version }
    }
    return { valid: false, error: (err as Error).message, version: entry.version }
  }
}

export function hasSchema(channel: string): boolean {
  return schemas.has(channel)
}

export function listSchemas(): Array<{ channel: string; version: number }> {
  return Array.from(schemas.entries()).map(([channel, entry]) => ({
    channel,
    version: entry.version,
  }))
}
