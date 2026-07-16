import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  stages: [
    { duration: '30s', target: 100 },
    { duration: '1m', target: 100 },
    { duration: '30s', target: 500 },
    { duration: '1m', target: 500 },
    { duration: '30s', target: 0 },
  ],
}

export default function () {
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1c2VyMSIsImlhdCI6MTc4NDIwNDU4NH0.vD98NdjBXYBYE0aAQi6HeiitwlwELxHMKMSTLp2dFCo'
  const res = http.get(`http://localhost:3001/health`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  check(res, { 'health is 200': (r) => r.status === 200 })
  sleep(1)
}
