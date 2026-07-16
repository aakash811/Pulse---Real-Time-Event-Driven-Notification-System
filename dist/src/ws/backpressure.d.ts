import type { ConnectionLike } from '../types.js';
export declare class OutboundBuffer {
    private buffer;
    private readonly limit;
    private droppedCount;
    constructor(limit?: number);
    push(event: unknown): boolean;
    flush(connection: ConnectionLike): void;
    get length(): number;
    get drops(): number;
}
export declare function handleBackpressure(connection: ConnectionLike, event: unknown, limit?: number): boolean;
export declare function flushBuffer(connection: ConnectionLike): void;
//# sourceMappingURL=backpressure.d.ts.map