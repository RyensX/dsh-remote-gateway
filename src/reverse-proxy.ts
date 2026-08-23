import { request as httpRequest } from 'node:http'
import type {
  IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders, ServerResponse,
} from 'node:http'
import type { Duplex } from 'node:stream'
import { stripGatewayCookies, type AuthenticatedSession, type AuthSessionManager } from './auth-sessions.ts'

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

const UPSTREAM_IDLE_TIMEOUT_MS = 120_000
const UPSTREAM_UPGRADE_TIMEOUT_MS = 15_000
const EXPECTED_TRANSPORT_ERRORS = new Set(['ECONNRESET', 'EPIPE', 'ERR_STREAM_DESTROYED'])

/** Streaming HTTP/SSE/WebSocket proxy to the loopback-only DSH server. */
export class ReverseProxy {
  constructor(
    private readonly upstreamPort: number,
    private readonly sessions: AuthSessionManager,
    private readonly logError: (error: Error) => void,
  ) {}

  proxyHttp(request: IncomingMessage, response: ServerResponse, session: AuthenticatedSession): void {
    this.sessions.touch(session)
    let upstreamResponse: IncomingMessage | undefined
    let downstreamClosed = false
    const upstream = httpRequest({
      hostname: '127.0.0.1',
      port: this.upstreamPort,
      method: request.method,
      path: request.url,
      headers: this.upstreamHeaders(request.headers, false),
    })
    const closeUpstream = (): void => {
      upstreamResponse?.destroy()
      upstream.destroy()
    }
    let release = this.sessions.track(session, () => {
      downstreamClosed = true
      closeUpstream()
      response.destroy()
    })
    const cleanup = (): void => {
      release()
      release = () => {}
    }
    request.on('data', () => { this.sessions.touch(session) })
    request.once('aborted', () => {
      downstreamClosed = true
      closeUpstream()
      response.destroy()
      cleanup()
    })
    response.once('finish', cleanup)
    response.once('close', () => {
      if (!response.writableFinished) {
        downstreamClosed = true
        closeUpstream()
      }
      cleanup()
    })

    upstream.setTimeout(UPSTREAM_IDLE_TIMEOUT_MS, () => {
      upstream.destroy(new Error('DSH upstream timed out'))
    })
    upstream.once('response', (receivedResponse) => {
      upstreamResponse = receivedResponse
      if (downstreamClosed || response.destroyed) {
        receivedResponse.destroy()
        upstream.destroy()
        cleanup()
        return
      }
      const headers = this.responseHeaders(receivedResponse.headers, session.origin)
      if (receivedResponse.statusMessage === undefined) {
        response.writeHead(receivedResponse.statusCode ?? 502, headers)
      } else {
        response.writeHead(receivedResponse.statusCode ?? 502, receivedResponse.statusMessage, headers)
      }
      receivedResponse.once('error', (error) => {
        if (!downstreamClosed && shouldLogTransportError(error)) this.logError(error)
        if (!response.destroyed) response.destroy(error)
        cleanup()
      })
      receivedResponse.pipe(response)
    })
    upstream.once('error', (error) => {
      cleanup()
      if (!downstreamClosed && shouldLogTransportError(error)) this.logError(error)
      if (downstreamClosed || response.destroyed) return
      if (response.headersSent) response.destroy(error)
      else {
        response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
        response.end('DSH upstream unavailable')
      }
    })
    request.pipe(upstream)
  }

  proxyUpgrade(
    request: IncomingMessage,
    clientSocket: Duplex,
    head: Buffer,
    session: AuthenticatedSession,
  ): void {
    this.sessions.touch(session)
    const upstreamRequest = httpRequest({
      hostname: '127.0.0.1',
      port: this.upstreamPort,
      method: request.method,
      path: request.url,
      headers: this.upstreamHeaders(request.headers, true),
    })
    let settled = false
    let clientClosed = false
    let upstreamSocket: Duplex | undefined
    let upstreamResponse: IncomingMessage | undefined
    let release = this.sessions.track(session, () => {
      clientClosed = true
      clientSocket.destroy()
      upstreamRequest.destroy()
      upstreamSocket?.destroy()
      upstreamResponse?.destroy()
    })
    const cleanup = (): void => {
      release()
      release = () => {}
    }
    const closeUpstream = (): void => {
      upstreamRequest.destroy()
      upstreamSocket?.destroy()
      upstreamResponse?.destroy()
    }
    clientSocket.on('error', (error) => {
      clientClosed = true
      if (shouldLogTransportError(error)) this.logError(error)
      closeUpstream()
      cleanup()
    })
    clientSocket.once('close', () => {
      clientClosed = true
      closeUpstream()
      cleanup()
    })
    const fail = (status: number, message: string): void => {
      if (settled) return
      settled = true
      if (clientClosed || clientSocket.destroyed) {
        cleanup()
        return
      }
      writeSocketResponse(clientSocket, status, message, {
        'content-type': 'text/plain; charset=utf-8',
        connection: 'close',
      })
      clientSocket.end(message)
      cleanup()
    }
    upstreamRequest.setTimeout(UPSTREAM_UPGRADE_TIMEOUT_MS, () => {
      upstreamRequest.destroy(new Error('DSH upstream upgrade timed out'))
    })
    upstreamRequest.once('upgrade', (receivedResponse, receivedSocket, upstreamHead) => {
      settled = true
      upstreamSocket = receivedSocket
      if ('setTimeout' in receivedSocket && typeof receivedSocket.setTimeout === 'function') {
        receivedSocket.setTimeout(0)
      }
      if (clientClosed || clientSocket.destroyed) {
        receivedSocket.destroy()
        cleanup()
        return
      }
      writeUpgradeResponse(clientSocket, receivedResponse)
      if (head.length > 0) receivedSocket.write(head)
      if (upstreamHead.length > 0) clientSocket.write(upstreamHead)

      clientSocket.on('data', () => { this.sessions.touch(session) })
      receivedSocket.once('close', () => {
        cleanup()
        clientSocket.destroy()
      })
      receivedSocket.on('error', (error) => {
        if (shouldLogTransportError(error)) this.logError(error)
        clientSocket.destroy()
      })
      clientSocket.pipe(receivedSocket)
      receivedSocket.pipe(clientSocket)
    })
    upstreamRequest.once('response', (receivedResponse) => {
      if (settled) return
      settled = true
      upstreamResponse = receivedResponse
      if (clientClosed || clientSocket.destroyed) {
        receivedResponse.destroy()
        cleanup()
        return
      }
      writeUpgradeResponse(clientSocket, receivedResponse)
      receivedResponse.once('error', (error) => {
        if (shouldLogTransportError(error)) this.logError(error)
        clientSocket.destroy()
        cleanup()
      })
      receivedResponse.pipe(clientSocket)
      receivedResponse.once('end', () => {
        clientSocket.end()
        cleanup()
      })
    })
    upstreamRequest.once('error', (error) => {
      if (!clientClosed && shouldLogTransportError(error)) this.logError(error)
      fail(502, 'DSH upstream unavailable')
    })
    upstreamRequest.end()
  }

  private upstreamHeaders(input: IncomingHttpHeaders, upgrade: boolean): OutgoingHttpHeaders {
    const headers: OutgoingHttpHeaders = {}
    const hopByHop = connectionSpecificHeaders(input)
    for (const [name, value] of Object.entries(input)) {
      const lower = name.toLowerCase()
      if (lower === 'forwarded' || lower.startsWith('x-forwarded-')) continue
      if (hopByHop.has(lower) || (upgrade && lower === 'content-length')) continue
      if (lower === 'cookie') {
        const cookie = stripGatewayCookies(typeof value === 'string' ? value : undefined)
        if (cookie !== undefined) headers.cookie = cookie
        continue
      }
      headers[name] = value
    }
    headers.host = `127.0.0.1:${String(this.upstreamPort)}`
    if (input.origin !== undefined) headers.origin = `http://127.0.0.1:${String(this.upstreamPort)}`
    if (upgrade) {
      headers.connection = 'Upgrade'
      headers.upgrade = input.upgrade ?? 'websocket'
    }
    return headers
  }

  private responseHeaders(input: IncomingHttpHeaders, publicOrigin: string): OutgoingHttpHeaders {
    const headers: OutgoingHttpHeaders = {}
    const hopByHop = connectionSpecificHeaders(input)
    for (const [name, value] of Object.entries(input)) {
      if (hopByHop.has(name.toLowerCase())) continue
      headers[name] = value
    }
    const location = input.location
    if (location !== undefined) headers.location = rewriteLocation(location, publicOrigin, this.upstreamPort)
    return headers
  }
}

function rewriteLocation(location: string, publicOrigin: string, upstreamPort: number): string {
  let parsed: URL
  try {
    parsed = new URL(location)
  } catch {
    return location
  }
  if (parsed.hostname !== '127.0.0.1' || parsed.port !== String(upstreamPort)) return location
  return `${publicOrigin}${parsed.pathname}${parsed.search}${parsed.hash}`
}

function writeUpgradeResponse(socket: Duplex, response: IncomingMessage): void {
  const lines = [`HTTP/1.1 ${String(response.statusCode ?? 502)} ${response.statusMessage ?? ''}`.trimEnd()]
  const hopByHop = connectionSpecificHeaders(response.headers)
  for (let index = 0; index < response.rawHeaders.length; index += 2) {
    const name = response.rawHeaders[index]
    const value = response.rawHeaders[index + 1]
    if (name === undefined || value === undefined) continue
    const lower = name.toLowerCase()
    if (hopByHop.has(lower)) continue
    lines.push(`${name}: ${value}`)
  }
  if (response.statusCode === 101) {
    lines.push('Connection: Upgrade')
    lines.push(`Upgrade: ${response.headers.upgrade ?? 'websocket'}`)
  }
  socket.write(`${lines.join('\r\n')}\r\n\r\n`)
}

export function writeSocketResponse(
  socket: Duplex,
  status: number,
  message: string,
  headers: Record<string, string> = {},
): void {
  const names: Record<number, string> = {
    400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 421: 'Misdirected Request',
    429: 'Too Many Requests',
    502: 'Bad Gateway', 503: 'Service Unavailable',
  }
  const lines = [`HTTP/1.1 ${String(status)} ${names[status] ?? 'Error'}`]
  for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`)
  lines.push(`content-length: ${String(Buffer.byteLength(message))}`)
  socket.write(`${lines.join('\r\n')}\r\n\r\n`)
}

function connectionSpecificHeaders(input: IncomingHttpHeaders): Set<string> {
  const headers = new Set(HOP_BY_HOP_HEADERS)
  const connection = input.connection
  for (const token of connection?.split(',') ?? []) {
    const normalized = token.trim().toLowerCase()
    if (normalized !== '') headers.add(normalized)
  }
  return headers
}

function shouldLogTransportError(error: Error): boolean {
  return !EXPECTED_TRANSPORT_ERRORS.has((error as NodeJS.ErrnoException).code ?? '')
}
