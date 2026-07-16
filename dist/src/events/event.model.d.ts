import type { Event } from '../types.js';
export declare function generateEventId(channel: string, seq: number): string;
export declare function createEvent(channel: string, payload: unknown, targetUserId?: string): Omit<Event, 'createdAt'>;
//# sourceMappingURL=event.model.d.ts.map