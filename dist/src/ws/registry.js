"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registry = exports.ConnectionRegistry = void 0;
class ConnectionRegistry {
    registry = new Map();
    register(userId, connection) {
        const existing = this.registry.get(userId);
        if (existing) {
            existing.add(connection);
        }
        else {
            this.registry.set(userId, new Set([connection]));
        }
    }
    unregister(userId, connectionId) {
        const connections = this.registry.get(userId);
        if (!connections)
            return;
        connections.forEach((c) => {
            if (c.connectionId === connectionId) {
                c.close(1000, 'unregistering');
            }
        });
        connections.forEach((c) => {
            if (c.connectionId === connectionId) {
                connections.delete(c);
            }
        });
        if (connections.size === 0) {
            this.registry.delete(userId);
        }
    }
    getConnections(userId) {
        const connections = this.registry.get(userId);
        return connections ? Array.from(connections) : [];
    }
    getAll() {
        return this.registry;
    }
    get size() {
        return this.registry.size;
    }
    get totalConnections() {
        let total = 0;
        this.registry.forEach((set) => {
            total += set.size;
        });
        return total;
    }
    hasUser(userId) {
        return this.registry.has(userId) && (this.registry.get(userId)?.size ?? 0) > 0;
    }
}
exports.ConnectionRegistry = ConnectionRegistry;
exports.registry = new ConnectionRegistry();
//# sourceMappingURL=registry.js.map