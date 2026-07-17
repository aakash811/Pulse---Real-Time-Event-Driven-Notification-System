import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  stages: [
    { duration: '1m', target: 500 },
    { duration: '2m', target: 2000 },
    { duration: '1m', target: 5000 },
    { duration: '2m', target: 5000 },
    { duration: '1m', target: 0 },
  ],
}

export default function () {
  const res = http.get('http://localhost:3001/health')
  check(res, { 'health is 200': (r) => r.status === 200 })
  sleep(1)
}
