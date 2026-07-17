import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "node:http";
import { config } from "../config/index.js";
import { verifyJwt } from "../auth/jwt.middleware.js";
import { registry } from "./registry.js";
import { Connection } from "./connection.js";
import { startGlobalHeartbeatChecker } from "./heartbeat.js";
import { backfillEvents } from "../events/backfill.js";
import {
  addTopicSubscription,
  removeTopicSubscription,
  subscribeToTopic,
  unsubscribeFromTopic,
} from "../fanout/subscriber.js";
import { getTopicChannel } from "../fanout/channels.js";
import { createLogger } from "../config/logger.js";
import { metrics } from "../metrics/prometheus.js";

const logger = createLogger({ module: "ws-server" });
const CHANNEL_PATTERN = /^[a-zA-Z0-9_\-:]{1,128}$/;

export function createWSServer(httpServer?: ReturnType<typeof createServer>): {
  wss: WebSocketServer;
  httpServer: ReturnType<typeof createServer>;
  close: () => Promise<void>;
} {
  const server = httpServer || createServer();

  const wss = new WebSocketServer({
    server: server,
    path: "/ws",
  });

  const markDisconnected = (connection: Connection, userId: string) => {
    if (connection.disconnected) return;
    connection.disconnected = true;
    connection.channelSubscriptions.forEach((channel) => {
      if (channel.startsWith('topic:')) {
        removeTopicSubscription(connection.connectionId, channel)
      }
    })
    connection.channelSubscriptions.clear()
    if (registry.unregister(userId, connection.connectionId)) {
      metrics?.connectionsActive.dec();
    }
  };

  const validateChannel = (channel: string): boolean => {
    return CHANNEL_PATTERN.test(channel);
  };

  wss.on("connection", (socket, req) => {
    logger.info(
      { url: req.url, instanceId: config.instanceId },
      "WS connection attempt",
    );

    let authenticated = false;
    let userId: string | null = null;
    const connection = new Connection("", socket);

    const finalizeAuth = (token: string, lastEventId?: string) => {
      try {
        const payload = config.skipWsAuth
          ? { userId: `loadtest-${connection.connectionId.slice(0, 8)}` }
          : verifyJwt(token);
        userId = payload.userId;
        connection.userId = userId;
        registry.register(userId, connection);

        logger.info(
          {
            userId,
            connectionId: connection.connectionId,
            instanceId: config.instanceId,
          },
          "Client authenticated",
        );

        metrics?.connectionsActive.inc();

        connection.startHeartbeat(
          config.heartbeatIntervalMs,
          config.heartbeatTimeoutMs,
          () => {
            logger.warn(
              { userId, connectionId: connection.connectionId },
              "Heartbeat timeout",
            );
            markDisconnected(connection, userId as string);
          },
        );

        if (lastEventId) {
          const userChannel = `user:${userId}`;
          backfillEvents(connection, userChannel, lastEventId).catch((err) => {
            logger.error(
              {
                connectionId: connection.connectionId,
                err: (err as Error).message,
              },
              "Auto-backfill failed",
            );
          });
        }

        connection.send({
          type: "connected",
          connectionId: connection.connectionId,
          instanceId: config.instanceId,
        });
        authenticated = true;
      } catch (err) {
        logger.warn({ reason: (err as Error).message }, "Auth failed");
        socket.close(4001, "Authentication failed");
      }
    };

    socket.on("message", (data) => {
      try {
        const message = JSON.parse(data.toString());

        if (!authenticated) {
          if (message.type === "auth" && message.token) {
            finalizeAuth(message.token, message.lastEventId);
            return;
          }
          socket.close(4001, "Authentication required");
          return;
        }

        if (message.type === "auth" && message.token) {
          socket.close(4001, "Authentication already completed");
          return;
        }

        if (message.type === "subscribe" && message.channel) {
          if (!validateChannel(message.channel)) {
            connection.send({
              type: "error",
              message: "Invalid channel format",
            });
            return;
          }
          connection.addChannel(message.channel);

          if (message.channel.startsWith("topic:")) {
            const redisChannel = addTopicSubscription(
              connection.connectionId,
              message.channel,
            );
            subscribeToTopic(redisChannel);
          }

          connection.send({ type: "subscribed", channel: message.channel });
          return;
        }
        if (message.type === "unsubscribe" && message.channel) {
          if (!validateChannel(message.channel)) {
            connection.send({
              type: "error",
              message: "Invalid channel format",
            });
            return;
          }
          connection.removeChannel(message.channel);

          if (message.channel.startsWith("topic:")) {
            const redisChannel = getTopicChannel(message.channel);
            removeTopicSubscription(connection.connectionId, message.channel);
            unsubscribeFromTopic(redisChannel);
          }

          connection.send({ type: "unsubscribed", channel: message.channel });
          return;
        }
        connection.send({ type: "ack", echo: message });
      } catch (err) {
        logger.warn(
          {
            userId: connection.userId || "unknown",
            connectionId: connection.connectionId,
            err: (err as Error).message,
          },
          "Bad message",
        );
      }
    });

    socket.on("close", () => {
      if (userId) {
        logger.info(
          { userId, connectionId: connection.connectionId },
          "Client disconnected",
        );
        markDisconnected(connection, userId);
      }
    });

    socket.on("error", (err) => {
      logger.error(
        {
          userId: connection.userId || "unknown",
          connectionId: connection.connectionId,
          err: err.message,
        },
        "Socket error",
      );
      if (userId) {
        markDisconnected(connection, userId);
      }
    });
  });

  wss.on("error", (err) => {
    logger.error({ err: err.message }, "WS server error");
  });

  return {
    wss,
    httpServer: server,
    close: () =>
      new Promise<void>((resolve) => {
        let resolved = false
        const finish = () => {
          if (!resolved) {
            resolved = true
            resolve()
          }
        }
        const timeout = setTimeout(() => {
          wss.clients.forEach((client) => {
            try {
              client.terminate()
            } catch {
              // ignore
            }
          })
          finish()
        }, 5000)

        wss.close(() => {
          clearTimeout(timeout)
          finish()
        })
        server.close(() => {
          clearTimeout(timeout)
          finish()
        })
      }),
  };
}
