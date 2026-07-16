import type { Event } from '../types.js'

export function generateEventId(channel: string, seq: number): string {
  return `${channel}:${seq.toString().padStart(10, '0')}`
}

export function createEvent(channel: string, payload: unknown, targetUserId?: string): Omit<Event, 'createdAt'> {
  return {
    eventId: generateEventId(channel, Date.now()),
    channel,
    payload,
    targetUserId
  }
}
