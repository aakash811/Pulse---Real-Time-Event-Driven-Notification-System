import Redis from 'ioredis';
export declare function setUserOnline(redis: Redis, userId: string): Promise<number>;
export declare function setUserOffline(redis: Redis, userId: string): Promise<boolean>;
export declare function isUserOnline(redis: Redis, userId: string): Promise<boolean>;
export declare function getConnectionCount(redis: Redis, userId: string): Promise<number>;
export declare function refreshPresence(redis: Redis, userId: string): Promise<void>;
//# sourceMappingURL=presence.service.d.ts.map