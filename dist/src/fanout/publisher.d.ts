import Redis from 'ioredis';
import type { Event } from '../types.js';
export declare function publishEvent(redis: Redis, event: Event): Promise<void>;
export declare function publishToTopic(redis: Redis, topic: string, event: Event): Promise<void>;
//# sourceMappingURL=publisher.d.ts.map