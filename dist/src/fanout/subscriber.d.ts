import Redis from 'ioredis';
export declare function subscribeToChannels(redis: Redis, channels: string[]): void;
export declare function subscribeToAllChannels(redis: Redis): Promise<void>;
//# sourceMappingURL=subscriber.d.ts.map