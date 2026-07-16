export type ConnectionLike = {
    connectionId: string;
    userId: string;
    socket: import('ws').WebSocket;
    outboundBuffer: unknown[];
    channelSubscriptions: Set<string>;
    lastPongAt: number;
    send(event: unknown): boolean;
    close(code?: number, reason?: string): void;
    addChannel(channel: string): void;
    removeChannel(channel: string): void;
    isOpen(): boolean;
};
export type ConnectionState = {
    connectionId: string;
    userId: string;
    connectedAt: number;
    lastPongAt: number;
};
export type Event = {
    eventId: string;
    channel: string;
    payload: unknown;
    createdAt: Date;
    targetUserId?: string;
};
export type PresenceState = {
    userId: string;
    online: boolean;
    connectionCount: number;
    lastSeenAt: Date;
};
export type FallbackNotification = {
    id?: number;
    userId: string;
    eventId: string;
    payload: unknown;
    status: string;
    createdAt?: Date;
};
//# sourceMappingURL=types.d.ts.map