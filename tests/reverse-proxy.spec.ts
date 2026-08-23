import { createServer, get, request as requestHttp } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { AuthSessionManager } from '../src/auth-sessions.ts'
import { ReverseProxy } from '../src/reverse-proxy.ts'

const closeTasks: Array<() => Promise<void>> = []
const ORIGIN = 'http://127.0.0.1:3080'

afterEach(async () => {
  await Promise.all(closeTasks.splice(0).map(close => close()))
})

describe('streaming reverse proxy', () => {
  it('preserves method/path/body while rewriting trust and cookie headers', async () => {
    const upstream = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', chunk => chunks.push(Buffer.from(chunk)))
      request.on('end', () => {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({
          method: request.method,
          url: request.url,
          host: request.headers.host,
          origin: request.headers.origin,
          cookie: request.headers.cookie,
          forwarded: request.headers['x-forwarded-for'],
          body: Buffer.concat(chunks).toString(),
        }))
      })
    })
    const upstreamPort = await listen(upstream)
    const sessions = new AuthSessionManager(180)
    const created = sessions.create('127.0.0.1', ORIGIN, false)
    const proxy = new ReverseProxy(upstreamPort, sessions, () => {})
    const gateway = createServer((request, response) => proxy.proxyHttp(request, response, created.session))
    const gatewayPort = await listen(gateway)
    closeTasks.push(() => closeServer(gateway), () => closeServer(upstream))

    const response = await fetch(`http://127.0.0.1:${String(gatewayPort)}/echo?q=1`, {
      method: 'POST',
      headers: {
        origin: `http://127.0.0.1:${String(gatewayPort)}`,
        cookie: `other=kept; ${created.cookie.split(';', 1)[0]}`,
        'x-forwarded-for': '203.0.113.8',
      },
      body: 'payload',
    })
    await expect(response.json()).resolves.toEqual({
      method: 'POST',
      url: '/echo?q=1',
      host: `127.0.0.1:${String(upstreamPort)}`,
      origin: `http://127.0.0.1:${String(upstreamPort)}`,
      cookie: 'other=kept',
      body: 'payload',
    })
    sessions.dispose()
  })

  it('proxies WebSocket upgrades bidirectionally', async () => {
    const upstream = createServer()
    const wsServer = new WebSocketServer({ noServer: true })
    upstream.on('upgrade', (request, socket, head) => {
      wsServer.handleUpgrade(request, socket, head, (ws) => {
        ws.on('message', message => ws.send(`echo:${message.toString()}`))
      })
    })
    const upstreamPort = await listen(upstream)
    const sessions = new AuthSessionManager(180)
    const created = sessions.create('127.0.0.1', ORIGIN, false)
    const proxy = new ReverseProxy(upstreamPort, sessions, () => {})
    const gateway = createServer()
    gateway.on('upgrade', (request, socket, head) => proxy.proxyUpgrade(request, socket, head, created.session))
    const gatewayPort = await listen(gateway)
    closeTasks.push(async () => {
      for (const client of wsServer.clients) client.terminate()
      wsServer.close()
      await closeServer(gateway)
    }, () => closeServer(upstream))

    const client = new WebSocket(`ws://127.0.0.1:${String(gatewayPort)}/events`)
    const message = new Promise<string>((resolve, reject) => {
      client.once('open', () => client.send('hello'))
      client.once('message', data => resolve(data.toString()))
      client.once('error', reject)
    })
    await expect(message).resolves.toBe('echo:hello')
    client.terminate()
    sessions.dispose()
  })

  it('removes headers nominated by Connection before forwarding', async () => {
    const upstream = createServer((request, response) => {
      response.end(request.headers['x-remove-me'] ?? 'removed')
    })
    const upstreamPort = await listen(upstream)
    const sessions = new AuthSessionManager(180)
    const created = sessions.create('127.0.0.1', ORIGIN, false)
    const proxy = new ReverseProxy(upstreamPort, sessions, () => {})
    const gateway = createServer((request, response) => proxy.proxyHttp(request, response, created.session))
    const gatewayPort = await listen(gateway)
    closeTasks.push(() => closeServer(gateway), () => closeServer(upstream))

    const body = await new Promise<string>((resolve, reject) => {
      const request = requestHttp({
        hostname: '127.0.0.1',
        port: gatewayPort,
        headers: {
          connection: 'x-remove-me',
          'x-remove-me': 'secret',
        },
      }, (response) => {
        const chunks: Buffer[] = []
        response.on('data', chunk => chunks.push(Buffer.from(chunk)))
        response.once('end', () => { resolve(Buffer.concat(chunks).toString()) })
      })
      request.once('error', reject)
      request.end()
    })

    expect(body).toBe('removed')
    sessions.dispose()
  })

  it('rewrites loopback redirects from the authenticated session origin, not an untrusted Host', async () => {
    let upstreamPort = 0
    const upstream = createServer((_request, response) => {
      response.writeHead(302, { location: `http://127.0.0.1:${String(upstreamPort)}/target` })
      response.end()
    })
    upstreamPort = await listen(upstream)
    const sessions = new AuthSessionManager(180)
    const created = sessions.create('127.0.0.1', ORIGIN, false)
    const proxy = new ReverseProxy(upstreamPort, sessions, () => {})
    const gateway = createServer((request, response) => proxy.proxyHttp(request, response, created.session))
    const gatewayPort = await listen(gateway)
    closeTasks.push(() => closeServer(gateway), () => closeServer(upstream))

    const location = await new Promise<string | undefined>((resolve, reject) => {
      const request = requestHttp({
        hostname: '127.0.0.1',
        port: gatewayPort,
        headers: { host: 'evil.example' },
      }, (response) => {
        response.resume()
        response.once('end', () => { resolve(response.headers.location) })
      })
      request.once('error', reject)
      request.end()
    })

    expect(location).toBe(`${ORIGIN}/target`)
    sessions.dispose()
  })

  it('destroys a long-lived upstream response when the downstream disconnects', async () => {
    let resolveUpstreamClosed: (() => void) | undefined
    const upstreamClosed = new Promise<void>((resolve) => { resolveUpstreamClosed = resolve })
    const upstream = createServer((request, response) => {
      const timer = setInterval(() => { response.write('data: keepalive\n\n') }, 10)
      request.socket.once('close', () => {
        clearInterval(timer)
        resolveUpstreamClosed?.()
      })
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: first\n\n')
    })
    const upstreamPort = await listen(upstream)
    const sessions = new AuthSessionManager(180)
    const created = sessions.create('127.0.0.1', ORIGIN, false)
    const proxy = new ReverseProxy(upstreamPort, sessions, () => {})
    const gateway = createServer((request, response) => proxy.proxyHttp(request, response, created.session))
    const gatewayPort = await listen(gateway)
    closeTasks.push(() => closeServer(gateway), () => closeServer(upstream))

    await new Promise<void>((resolve, reject) => {
      const request = get(`http://127.0.0.1:${String(gatewayPort)}/events`, (response) => {
        response.once('data', () => {
          request.destroy()
          response.destroy()
          resolve()
        })
      })
      request.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') reject(error)
      })
    })
    const closed = await Promise.race([
      upstreamClosed.then(() => true),
      new Promise<false>(resolve => { setTimeout(() => { resolve(false) }, 500) }),
    ])

    expect(closed).toBe(true)
    sessions.dispose()
  })
})

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return (server.address() as AddressInfo).port
}

async function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
  if (!server.listening) return
  await new Promise<void>(resolve => server.close(() => resolve()))
}
