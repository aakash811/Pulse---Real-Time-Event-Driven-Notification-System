export declare const config: {
    readonly port: number;
    readonly redisUrl: string;
    readonly postgresUrl: string;
    readonly jwtSecret: string;
    readonly instanceId: string;
    readonly heartbeatIntervalMs: number;
    readonly heartbeatTimeoutMs: number;
    readonly backfillMaxEvents: number;
    readonly backfillMaxAgeMs: number;
    readonly bufferLimit: number;
    readonly presenceDebounceMs: number;
    readonly metricsPort: number;
    readonly logLevel: string;
};
export type Config = typeof config;
//# sourceMappingURL=index.d.ts.map