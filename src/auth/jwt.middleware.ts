import jwt from 'jsonwebtoken'
import { config } from '../config/index.js'

export interface JwtPayload {
  userId: string
  [key: string]: unknown
}

export function verifyJwt(token: string): JwtPayload {
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as JwtPayload
    if (!decoded.userId || typeof decoded.userId !== 'string') {
      throw new Error('JWT missing userId')
    }
    return decoded
  } catch (err) {
    throw new Error(`Invalid JWT: ${(err as Error).message}`)
  }
}
