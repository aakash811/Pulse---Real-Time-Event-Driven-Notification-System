import http from 'node:http';
import client from 'prom-client';
export declare const metrics: {
    connectionsActive: client.Gauge<"instance_id">;
    connectionsTotal: client.Counter<string>;
    eventsPublished: client.Counter<"channel">;
    eventsDelivered: client.Counter<"channel">;
    eventsDropped: client.Counter<"reason">;
    deliveryLatency: client.Histogram<"channel">;
    presenceOnlineUsers: client.Gauge<string>;
    fallbackQueueDepth: client.Gauge<string>;
};
export declare function initMetrics(): http.Server;
//# sourceMappingURL=prometheus.d.ts.map