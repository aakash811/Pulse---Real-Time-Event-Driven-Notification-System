"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyJwt = verifyJwt;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const index_js_1 = require("../config/index.js");
function verifyJwt(token) {
    try {
        const decoded = jsonwebtoken_1.default.verify(token, index_js_1.config.jwtSecret);
        if (!decoded.userId || typeof decoded.userId !== 'string') {
            throw new Error('JWT missing userId');
        }
        return decoded;
    }
    catch (err) {
        throw new Error(`Invalid JWT: ${err.message}`);
    }
}
//# sourceMappingURL=jwt.middleware.js.map