import { Request, Response, NextFunction } from 'express'
import { randomUUID } from 'crypto'

export function correlationId(req: Request, _res: Response, next: NextFunction): void {
  const id = req.header('X-Correlation-ID') || randomUUID()
  req.correlationId = id
  _res.setHeader('X-Correlation-ID', id)
  next()
}

declare global {
  namespace Express {
    interface Request {
      correlationId?: string
    }
  }
}

export function getCorrelationId(req: Request): string {
  return req.correlationId || randomUUID()
}
