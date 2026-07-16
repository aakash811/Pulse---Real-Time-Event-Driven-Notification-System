import { ConnectionLike } from '../types.js';
export declare class ConnectionRegistry {
    private registry;
    register(userId: string, connection: ConnectionLike): void;
    unregister(userId: string, connectionId: string): void;
    getConnections(userId: string): ConnectionLike[];
    getAll(): Map<string, Set<ConnectionLike>>;
    get size(): number;
    get totalConnections(): number;
    hasUser(userId: string): boolean;
}
export declare const registry: ConnectionRegistry;
//# sourceMappingURL=registry.d.ts.map