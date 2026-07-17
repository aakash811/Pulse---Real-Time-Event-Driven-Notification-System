import { describe, it, expect } from 'vitest'
import { createEvent, generateEventId } from '../../src/events/event.model'

describe('Event Model', () => {
  it('generates deterministic event ID', () => {
    const id1 = generateEventId('user:123', 1)
    const id2 = generateEventId('user:123', 2)
    expect(id1).toBe('user:123:0000000001')
    expect(id2).toBe('user:123:0000000002')
  })

  it('creates event with channel and payload', () => {
    const event = createEvent('user:user1', { text: 'hello' }, 'user1', 42)
    expect(event.channel).toBe('user:user1')
    expect(event.payload).toEqual({ text: 'hello' })
    expect(event.targetUserId).toBe('user1')
    expect(event.eventId).toBe('user:user1:0000000042')
  })
})
