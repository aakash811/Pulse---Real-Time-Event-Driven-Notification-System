import Redis from 'ioredis';
export declare const redis: Redis;
export declare function getUserChannel(userId: string): string;
export declare function getTopicChannel(topic: string): string;
export declare function getEventSeqKey(channel: string): string;
export declare function getPresenceKey(userId: string): string;
export declare function getFallbackQueueKey(): string;
//# sourceMappingURL=channels.d.ts.map