import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
export declare function createWSServer(httpServer?: ReturnType<typeof createServer>): {
    wss: WebSocketServer;
    httpServer: ReturnType<typeof createServer>;
    close: () => Promise<void>;
};
//# sourceMappingURL=server.d.ts.map