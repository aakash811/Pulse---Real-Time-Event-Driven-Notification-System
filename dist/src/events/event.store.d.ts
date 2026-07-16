import type { Event } from '../types.js';
export declare function initEventStore(): Promise<void>;
export declare function insertEvent(event: Omit<Event, 'createdAt'> & {
    createdAt?: Date;
}): Promise<Event>;
export declare function getEventsSince(channel: string, lastEventId: string, limit?: number): Promise<Event[]>;
export declare function getEventsSinceTimestamp(channel: string, since: Date, limit?: number): Promise<Event[]>;
//# sourceMappingURL=event.store.d.ts.map