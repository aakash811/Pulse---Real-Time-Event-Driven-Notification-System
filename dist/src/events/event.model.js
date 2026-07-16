"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateEventId = generateEventId;
exports.createEvent = createEvent;
function generateEventId(channel, seq) {
    return `${channel}:${seq.toString().padStart(10, '0')}`;
}
function createEvent(channel, payload, targetUserId) {
    return {
        eventId: generateEventId(channel, Date.now()),
        channel,
        payload,
        targetUserId
    };
}
//# sourceMappingURL=event.model.js.map