import type { Event } from '../types.js'

export function generateEventId(channel: string, seq: number): string {
  return `${channel}:${seq.toString().padStart(10, '0')}`
}

export function createEvent(channel: string, payload: unknown, targetUserId?: string, seq?: number): Omit<Event, 'createdAt'> {
  return {
    eventId: generateEventId(channel, seq || Date.now()),
    channel,
    payload,
    targetUserId
  }
}
