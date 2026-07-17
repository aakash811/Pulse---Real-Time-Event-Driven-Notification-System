import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  stages: [
    { duration: '30s', target: 100 },
    { duration: '2m', target: 1000 },
    { duration: '30s', target: 0 },
  ],
}

export default function () {
  const payload = JSON.stringify({
    channel: 'user:user1',
    payload: { text: 'hello from k6' },
    targetUserId: 'user1',
  })
  const res = http.post('http://localhost:3001/events', payload, {
    headers: {
      'Content-Type': 'application/json',
      'X-Publish-Key': 'dev-publish-key',
    },
  })
  check(res, { 'publish is 201': (r) => r.status === 201 })
  sleep(0.1)
}
