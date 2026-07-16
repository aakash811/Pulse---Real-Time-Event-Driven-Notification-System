import { Router } from 'express'
import { redis } from '../fanout/channels.js'
import { isUserOnline, getConnectionCount } from './presence.service.js'
import { createLogger } from '../config/logger.js'

const logger = createLogger({ module: 'presence-api' })

export function createPresenceApi(app: Router): void {
  app.get('/presence/:userId', async (req, res) => {
    const userId = req.params.userId
    try {
      const [online, count] = await Promise.all([
        isUserOnline(redis, userId),
        getConnectionCount(redis, userId)
      ])
      res.json({ userId, online, connectionCount: count })
    } catch (err) {
      logger.error({ userId, err: (err as Error).message }, 'Presence query failed')
      res.status(500).json({ error: 'Presence query failed' })
    }
  })
}
