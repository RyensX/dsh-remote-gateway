import { createServer as createHttpServer } from 'node:http'
import type { IncomingMessage, ServerResponse, Server } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { normalizeIp } from './access-policy.ts'
import { readTlsMaterial } from './tls-files.ts'
import type { ActiveListenerConfig, ResolvedGatewayConfig } from './types.ts'

export type RequestHandler = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>
export type UpgradeHandler = (request: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>

const HEADERS_TIMEOUT_MS = 15_000
const REQUEST_TIMEOUT_MS = 120_000
const TLS_HANDSHAKE_TIMEOUT_MS = 15_000
const MAX_CONNECTIONS = 256
const MAX_CONNECTIONS_PER_IP = 32
const MAX_HEADERS_COUNT = 100
const MAX_REQUESTS_PER_SOCKET = 100

/** Own the externally reachable HTTP(S) socket and every accepted connection. */
export class GatewayListener {
  private server: Server | undefined
  private readonly sockets = new Set<Duplex>()
  private readonly protectedSockets = new WeakSet<Duplex>()
  private readonly connectionCounts = new Map<string, number>()

  constructor(
    private readonly handleRequest: RequestHandler,
    private readonly handleUpgrade: UpgradeHandler,
    private readonly onRuntimeError: (error: Error) => void,
  ) {}

  async start(config: ResolvedGatewayConfig): Promise<ActiveListenerConfig> {
    if (this.server !== undefined) throw new Error('dsh-remote-gateway listener is already started')
    const requestListener = (request: IncomingMessage, response: ServerResponse): void => {
      Promise.resolve(this.handleRequest(request, response)).catch((error: unknown) => {
        this.onRuntimeError(asError(error))
        if (response.headersSent) response.destroy()
        else {
          response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
          response.end('internal gateway error')
        }
      })
    }
    const commonOptions = {
      headersTimeout: HEADERS_TIMEOUT_MS,
      requestTimeout: REQUEST_TIMEOUT_MS,
      connectionsCheckingInterval: 1_000,
      maxHeaderSize: 16 * 1024,
      requireHostHeader: true,
    }
    const server = config.tls.enabled
      ? createHttpsServer({
          ...commonOptions,
          ...await readTlsMaterial(config),
          handshakeTimeout: TLS_HANDSHAKE_TIMEOUT_MS,
          minVersion: 'TLSv1.2',
        }, requestListener)
      : createHttpServer(commonOptions, requestListener)
    this.server = server
    server.maxConnections = MAX_CONNECTIONS
    server.maxHeadersCount = MAX_HEADERS_COUNT
    server.maxRequestsPerSocket = MAX_REQUESTS_PER_SOCKET
    server.on('connection', (socket) => {
      const ip = normalizeIp(socket.remoteAddress) ?? '<unknown>'
      const count = this.connectionCounts.get(ip) ?? 0
      if (count >= MAX_CONNECTIONS_PER_IP) {
        socket.destroy()
        return
      }
      this.connectionCounts.set(ip, count + 1)
      this.trackSocket(socket)
      socket.once('close', () => {
        const remaining = (this.connectionCounts.get(ip) ?? 1) - 1
        if (remaining <= 0) this.connectionCounts.delete(ip)
        else this.connectionCounts.set(ip, remaining)
      })
    })
    server.on('upgrade', (request, socket, head) => {
      // HTTP upgrade sockets are application-owned; install this before any write or async work.
      this.trackSocket(socket)
      Promise.resolve(this.handleUpgrade(request, socket, head)).catch((error: unknown) => {
        this.onRuntimeError(asError(error))
        socket.destroy()
      })
    })

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(config.port ?? 0, config.listenAddress)
    })
    server.on('error', this.onRuntimeError)
    const address = server.address() as AddressInfo
    return {
      protocol: config.tls.enabled ? 'https' : 'http',
      listenAddress: config.listenAddress,
      port: address.port,
    }
  }

  async close(): Promise<void> {
    const server = this.server
    this.server = undefined
    if (server === undefined) return
    server.off('error', this.onRuntimeError)
    const closed = new Promise<void>((resolve) => {
      server.close(() => { resolve() })
    })
    server.closeAllConnections()
    for (const socket of this.sockets) socket.destroy()
    await closed
    this.connectionCounts.clear()
  }

  private trackSocket(socket: Duplex): void {
    this.sockets.add(socket)
    if (this.protectedSockets.has(socket)) return
    this.protectedSockets.add(socket)
    // Peer resets are connection-local and attacker-controlled; absorbing them prevents process-level errors and log floods.
    socket.on('error', () => {})
    socket.once('close', () => { this.sockets.delete(socket) })
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}
