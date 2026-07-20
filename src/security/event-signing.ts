import crypto from 'crypto'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'event-signing' })

const SIGNING_ENABLED = process.env.EVENT_SIGNING_ENABLED === 'true'
const SIGNING_SECRET = process.env.EVENT_SIGNING_SECRET
const KEY_ROTATION_INTERVAL = parseInt(process.env.EVENT_SIGNING_KEY_ROTATION_INTERVAL || '86400000', 10)

let currentKeyId = 1
let currentKey = SIGNING_SECRET || `default-key-${Date.now()}`
let lastRotation = Date.now()

function rotateKeyIfNeeded(): void {
  if (!SIGNING_ENABLED || !SIGNING_SECRET) {
    return
  }

  const now = Date.now()
  if (now - lastRotation > KEY_ROTATION_INTERVAL) {
    currentKeyId++
    currentKey = `${SIGNING_SECRET}-v${currentKeyId}`
    lastRotation = now
    logger.info({ keyId: currentKeyId }, 'Rotated event signing key')
  }
}

export function isEventSigningEnabled(): boolean {
  rotateKeyIfNeeded()
  return SIGNING_ENABLED && !!SIGNING_SECRET
}

export function signEvent(event: { eventId: string; channel: string; payload: unknown; createdAt: Date }): string {
  if (!isEventSigningEnabled()) {
    return ''
  }

  const payload = JSON.stringify(event.payload)
  const data = `${event.eventId}:${event.channel}:${payload}:${event.createdAt.toISOString()}`
  const signature = crypto.createHmac('sha256', currentKey).update(data).digest('hex')
  return `v${currentKeyId}:${signature}`
}

export function verifyEventSignature(
  event: { eventId: string; channel: string; payload: unknown; createdAt: Date },
  signature: string
): boolean {
  if (!isEventSigningEnabled()) {
    return true
  }

  if (!signature) {
    return false
  }

  const parts = signature.split(':')
  if (parts.length !== 2) {
    return false
  }

  const keyVersion = parts[0]
  const providedSignature = parts[1]

  if (keyVersion === `v${currentKeyId}`) {
    const expectedSignature = crypto.createHmac('sha256', currentKey).update(`${event.eventId}:${event.channel}:${JSON.stringify(event.payload)}:${event.createdAt.toISOString()}`).digest('hex')
    return crypto.timingSafeEqual(Buffer.from(providedSignature), Buffer.from(expectedSignature))
  }

  return false
}

export function getSigningPublicKey(): string {
  if (!SIGNING_SECRET) {
    return ''
  }
  return crypto.createHash('sha256').update(currentKey).digest('hex').slice(0, 32)
}

export function getKeyInfo(): { currentKeyId: number; lastRotation: number; nextRotation: number } {
  rotateKeyIfNeeded()
  return {
    currentKeyId,
    lastRotation,
    nextRotation: lastRotation + KEY_ROTATION_INTERVAL,
  }
}
