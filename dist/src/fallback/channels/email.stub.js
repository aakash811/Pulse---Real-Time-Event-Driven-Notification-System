"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendEmailNotification = sendEmailNotification;
const logger_js_1 = require("../../config/logger.js");
const logger = (0, logger_js_1.createLogger)({ module: 'email-stub' });
async function sendEmailNotification(userId, event) {
    logger.info({ userId, eventId: event.eventId, channel: event.channel }, '[email-stub] Would send email notification to user');
}
//# sourceMappingURL=email.stub.js.map