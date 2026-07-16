import type { Event } from '../types.js';
export declare function initFallbackQueue(): Promise<void>;
export declare function enqueueFallback(userId: string, event: Omit<Event, 'createdAt'>): Promise<void>;
export declare function getPendingForUser(userId: string): Promise<any[]>;
//# sourceMappingURL=fallback.queue.d.ts.map