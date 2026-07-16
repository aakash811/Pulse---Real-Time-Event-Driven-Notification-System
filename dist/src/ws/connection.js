"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Connection = void 0;
class Connection {
    connectionId;
    userId;
    socket;
    outboundBuffer = [];
    channelSubscriptions = new Set();
    lastPongAt = Date.now();
    closed = false;
    heartbeatTimer = null;
    constructor(userId, socket) {
        this.connectionId = `conn-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        this.userId = userId;
        this.socket = socket;
    }
    send(event) {
        if (this.closed)
            return false;
        const message = JSON.stringify(event);
        const readyState = this.socket.readyState;
        if (readyState === 1) {
            this.socket.send(message);
            return true;
        }
        this.outboundBuffer.push(event);
        return false;
    }
    close(code = 1000, reason = '') {
        if (this.closed)
            return;
        this.closed = true;
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        try {
            this.socket.close(code, reason);
        }
        catch {
            // ignore close errors
        }
    }
    addChannel(channel) {
        this.channelSubscriptions.add(channel);
    }
    removeChannel(channel) {
        this.channelSubscriptions.delete(channel);
    }
    isOpen() {
        return !this.closed && this.socket.readyState === 1;
    }
    startHeartbeat(intervalMs, timeoutMs, onTimeout) {
        this.heartbeatTimer = setInterval(() => {
            if (!this.isOpen()) {
                if (this.heartbeatTimer)
                    clearInterval(this.heartbeatTimer);
                return;
            }
            try {
                this.socket.ping();
            }
            catch {
                onTimeout();
            }
        }, intervalMs);
        const timeoutTimer = setInterval(() => {
            if (Date.now() - this.lastPongAt > timeoutMs) {
                onTimeout();
            }
        }, intervalMs);
        this.socket.on('pong', () => {
            this.lastPongAt = Date.now();
        });
    }
}
exports.Connection = Connection;
//# sourceMappingURL=connection.js.map