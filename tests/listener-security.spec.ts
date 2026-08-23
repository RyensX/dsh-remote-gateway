import { connect } from 'node:net'
import { createServer, get } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { GatewayListener } from '../src/listener.ts'
import type { ResolvedGatewayConfig } from '../src/types.ts'

function gatewayConfig(port?: number): ResolvedGatewayConfig {
  return {
    enabled: true,
    listenAddress: '127.0.0.1',
    ...(port === undefined ? {} : { port }),
    ipAllowlist: [],
    allowedHosts: [],
    authTtlMinutes: 180,
    tls: { enabled: false },
  }
}

function createListener(runtimeError = vi.fn()): GatewayListener {
  return new GatewayListener(
    (_request, response) => { response.end('ok') },
    (_request, socket) => { socket.destroy() },
    runtimeError,
  )
}

async function read(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    get(`http://127.0.0.1:${String(port)}/`, (response) => {
      const chunks: Buffer[] = []
      response.on('data', chunk => { chunks.push(Buffer.from(chunk)) })
      response.once('end', () => { resolve(Buffer.concat(chunks).toString('utf8')) })
    }).once('error', reject)
  })
}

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

  it('switches to a different port before closing the previous listener', async () => {
    const listener = createListener()
    const previous = await listener.start(gatewayConfig())

    const result = await listener.reconfigure(gatewayConfig(), gatewayConfig(previous.port))

    expect(result).toMatchObject({ ok: true, interrupted: false })
    if (!result.ok) throw result.error
    expect(result.active.port).not.toBe(previous.port)
    await expect(read(result.active.port)).resolves.toBe('ok')
    await listener.close()
  })

  it('rebinds the same port with a short listener interruption', async () => {
    const listener = createListener()
    const previous = await listener.start(gatewayConfig())
    const fixed = gatewayConfig(previous.port)

    const result = await listener.reconfigure(fixed, fixed)

    expect(result).toMatchObject({ ok: true, interrupted: true, active: previous })
    await expect(read(previous.port)).resolves.toBe('ok')
    await listener.close()
  })

  it('keeps the previous listener when a different target port is occupied', async () => {
    const occupied = createServer((_request, response) => { response.end('occupied') })
    await new Promise<void>((resolve, reject) => {
      occupied.once('error', reject)
      occupied.listen(0, '127.0.0.1', () => { resolve() })
    })
    const occupiedAddress = occupied.address()
    if (occupiedAddress === null || typeof occupiedAddress === 'string') throw new Error('Expected a TCP address')
    const listener = createListener()
    const previous = await listener.start(gatewayConfig())

    const result = await listener.reconfigure(gatewayConfig(occupiedAddress.port), gatewayConfig(previous.port))

    expect(result).toMatchObject({ ok: false, interrupted: false, active: previous })
    await expect(read(previous.port)).resolves.toBe('ok')
    await listener.close()
    await new Promise<void>(resolve => { occupied.close(() => { resolve() }) })
  })
})
