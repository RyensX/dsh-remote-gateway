import { connect } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { GatewayListener } from '../src/listener.ts'

describe('gateway listener transport hardening', () => {
  it('absorbs a TCP reset while writing an unauthenticated upgrade rejection', async () => {
    const runtimeError = vi.fn()
    const listener = new GatewayListener(
      (_request, response) => { response.end() },
      (_request, socket) => {
        socket.write('HTTP/1.1 401 Unauthorized\r\ncontent-length: 23\r\n\r\n')
        socket.end('authentication required')
      },
      runtimeError,
    )
    const active = await listener.start({
      enabled: true,
      listenAddress: '127.0.0.1',
      ipAllowlist: [],
      allowedHosts: [],
      authTtlMinutes: 180,
      tls: { enabled: false },
    })

    const client = connect(active.port, '127.0.0.1', () => {
      client.write([
        'GET / HTTP/1.1',
        `Host: 127.0.0.1:${String(active.port)}`,
        'Connection: Upgrade',
        'Upgrade: websocket',
        '',
        '',
      ].join('\r\n'))
      client.resetAndDestroy()
    })
    await new Promise(resolve => { setTimeout(resolve, 75) })

    expect(runtimeError).not.toHaveBeenCalled()
    await listener.close()
  })
})
