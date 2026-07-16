"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPresenceApi = createPresenceApi;
const channels_js_1 = require("../fanout/channels.js");
const presence_service_js_1 = require("./presence.service.js");
const logger_js_1 = require("../config/logger.js");
const logger = (0, logger_js_1.createLogger)({ module: 'presence-api' });
function createPresenceApi(app) {
    app.get('/presence/:userId', async (req, res) => {
        const userId = req.params.userId;
        try {
            const [online, count] = await Promise.all([
                (0, presence_service_js_1.isUserOnline)(channels_js_1.redis, userId),
                (0, presence_service_js_1.getConnectionCount)(channels_js_1.redis, userId)
            ]);
            res.json({ userId, online, connectionCount: count });
        }
        catch (err) {
            logger.error({ userId, err: err.message }, 'Presence query failed');
            res.status(500).json({ error: 'Presence query failed' });
        }
    });
}
//# sourceMappingURL=presence.api.js.map