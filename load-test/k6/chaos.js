import http from 'k6/http'
import { check, sleep } from 'k6'

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001'
const API_KEY = __ENV.API_KEY || 'dev-publish-key'
const TARGET_USER = __ENV.TARGET_USER || 'user1'

export const options = {
  scenarios: {
    publisher: {
      executor: 'constant-vus',
      vus: 10,
      duration: '5m',
      exec: 'publishEvents',
    },
    'health-checker': {
      executor: 'constant-vus',
      vus: 1,
      duration: '5m',
      exec: 'checkHealth',
    },
  },
}

export function publishEvents() {
  const payload = JSON.stringify({
    channel: `user:${TARGET_USER}`,
    payload: { text: 'chaos test event', timestamp: Date.now() },
    targetUserId: TARGET_USER,
  })

  const res = http.post(`${BASE_URL}/events`, payload, {
    headers: {
      'Content-Type': 'application/json',
      'X-Publish-Key': API_KEY,
    },
  })

  check(res, { 'publish is 201': (r) => r.status === 201 })
  sleep(0.05)
}

export function checkHealth() {
  const res = http.get(`${BASE_URL}/health`)
  check(res, { 'health is 200': (r) => r.status === 200 })
  sleep(1)
}

export function teardown() {
  console.log('Chaos test completed')
}
