"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPublishApi = createPublishApi;
const zod_1 = require("zod");
const channels_js_1 = require("../fanout/channels.js");
const publisher_js_1 = require("../fanout/publisher.js");
const event_store_js_1 = require("../events/event.store.js");
const presence_service_js_1 = require("../presence/presence.service.js");
const fallback_queue_js_1 = require("../fallback/fallback.queue.js");
const event_model_js_1 = require("../events/event.model.js");
const logger_js_1 = require("../config/logger.js");
const logger = (0, logger_js_1.createLogger)({ module: 'publish-api' });
const PublishSchema = zod_1.z.object({
    channel: zod_1.z.string().min(1),
    payload: zod_1.z.unknown(),
    targetUserId: zod_1.z.string().optional()
});
function createPublishApi(app) {
    app.post('/events', async (req, res) => {
        try {
            const body = PublishSchema.parse(req.body);
            const event = (0, event_model_js_1.createEvent)(body.channel, body.payload, body.targetUserId);
            const persisted = await (0, event_store_js_1.insertEvent)(event);
            await (0, publisher_js_1.publishEvent)(channels_js_1.redis, persisted);
            const online = body.targetUserId ? await (0, presence_service_js_1.isUserOnline)(channels_js_1.redis, body.targetUserId) : true;
            if (!online && body.targetUserId) {
                await (0, fallback_queue_js_1.enqueueFallback)(body.targetUserId, persisted);
            }
            res.status(201).json({ eventId: persisted.eventId, channel: persisted.channel, createdAt: persisted.createdAt });
        }
        catch (err) {
            if (err instanceof zod_1.z.ZodError) {
                logger.warn({ err: err.errors }, 'Invalid publish payload');
                res.status(400).json({ error: 'Invalid payload', details: err.errors });
                return;
            }
            logger.error({ err: err.message }, 'Publish failed');
            res.status(500).json({ error: 'Publish failed' });
        }
    });
}
//# sourceMappingURL=publish.route.js.map