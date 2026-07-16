import type { ConnectionLike } from '../types.js';
export declare class Connection implements ConnectionLike {
    readonly connectionId: string;
    readonly userId: string;
    readonly socket: import('ws').WebSocket;
    outboundBuffer: unknown[];
    channelSubscriptions: Set<string>;
    lastPongAt: number;
    private closed;
    private heartbeatTimer;
    constructor(userId: string, socket: import('ws').WebSocket);
    send(event: unknown): boolean;
    close(code?: number, reason?: string): void;
    addChannel(channel: string): void;
    removeChannel(channel: string): void;
    isOpen(): boolean;
    startHeartbeat(intervalMs: number, timeoutMs: number, onTimeout: () => void): void;
}
//# sourceMappingURL=connection.d.ts.map