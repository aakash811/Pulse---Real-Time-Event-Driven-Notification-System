export interface JwtPayload {
    userId: string;
    [key: string]: unknown;
}
export declare function verifyJwt(token: string): JwtPayload;
//# sourceMappingURL=jwt.middleware.d.ts.map