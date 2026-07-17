import ws from 'k6/ws'
import { check, sleep } from 'k6'

export const options = {
  stages: [
    { duration: '1m', target: 1000 },
    { duration: '2m', target: 5000 },
    { duration: '2m', target: 10000 },
    { duration: '1m', target: 0 },
  ],
}

let connected = false

export default function () {
  const url = 'ws://localhost:3001/ws'

  ws.connect(url, null, function (socket) {
    socket.on('open', () => {
      connected = true
    })

    socket.on('error', (err) => {
      console.log('WS error:', err)
    })

    socket.on('close', () => {
      connected = false
    })
  })

  sleep(30)
}

export function teardown() {
  console.log('Connection ramp test completed')
}
