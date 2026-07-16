"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OutboundBuffer = void 0;
exports.handleBackpressure = handleBackpressure;
exports.flushBuffer = flushBuffer;
const index_js_1 = require("../config/index.js");
class OutboundBuffer {
    buffer = [];
    limit;
    droppedCount = 0;
    constructor(limit = index_js_1.config.bufferLimit) {
        this.limit = limit;
    }
    push(event) {
        if (this.buffer.length >= this.limit) {
            this.buffer.shift();
            this.droppedCount++;
            return false;
        }
        this.buffer.push(event);
        return true;
    }
    flush(connection) {
        while (this.buffer.length > 0) {
            const event = this.buffer[0];
            if (!connection.send(event)) {
                break;
            }
            this.buffer.shift();
        }
    }
    get length() {
        return this.buffer.length;
    }
    get drops() {
        return this.droppedCount;
    }
}
exports.OutboundBuffer = OutboundBuffer;
function handleBackpressure(connection, event, limit = index_js_1.config.bufferLimit) {
    const currentLength = connection.outboundBuffer.length;
    if (currentLength >= limit) {
        const oldest = connection.outboundBuffer.shift();
        if (oldest !== undefined) {
            // drop oldest per rules.md policy
            return false;
        }
    }
    connection.outboundBuffer.push(event);
    return true;
}
function flushBuffer(connection) {
    while (connection.outboundBuffer.length > 0) {
        const event = connection.outboundBuffer[0];
        const sent = connection.send(event);
        if (!sent)
            break;
        connection.outboundBuffer.shift();
    }
}
//# sourceMappingURL=backpressure.js.map