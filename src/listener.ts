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

interface ListenerState {
  server: Server
  sockets: Set<Duplex>
  connectionCounts: Map<string, number>
  active: ActiveListenerConfig
}

export type ListenerReconfigureResult =
  | { ok: true; active: ActiveListenerConfig; interrupted: boolean }
  | { ok: false; active?: ActiveListenerConfig; interrupted: boolean; error: Error }

/** Own the externally reachable HTTP(S) socket and every accepted connection. */
export class GatewayListener {
  private state: ListenerState | undefined

  constructor(
    private readonly handleRequest: RequestHandler,
    private readonly handleUpgrade: UpgradeHandler,
    private readonly onRuntimeError: (error: Error) => void,
  ) {}

  async start(config: ResolvedGatewayConfig): Promise<ActiveListenerConfig> {
    if (this.state !== undefined) throw new Error('dsh-remote-gateway listener is already started')
    const state = await this.open(config)
    this.state = state
    return state.active
  }

  /** Replace the public listener without requiring the host process to restart. */
  async reconfigure(
    config: ResolvedGatewayConfig,
    fallbackConfig: ResolvedGatewayConfig,
  ): Promise<ListenerReconfigureResult> {
    const previous = this.state
    if (previous === undefined) {
      try {
        const state = await this.open(config)
        this.state = state
        return { ok: true, active: state.active, interrupted: false }
      } catch (error) {
        return { ok: false, interrupted: false, error: asError(error) }
      }
    }

    try {
      // Different endpoints can overlap briefly, avoiding an unnecessary outage.
      const replacement = await this.open(config)
      this.state = replacement
      await this.closeState(previous)
      return { ok: true, active: replacement.active, interrupted: false }
    } catch (error) {
      const failure = asError(error)
      if (!isAddressInUse(failure) || config.port !== previous.active.port) {
        return { ok: false, active: previous.active, interrupted: false, error: failure }
      }
    }

    // The same port cannot normally be bound twice. Close it only after the parallel attempt proves that.
    this.state = undefined
    await this.closeState(previous)
    try {
      const replacement = await this.open(config)
      this.state = replacement
      return { ok: true, active: replacement.active, interrupted: true }
    } catch (error) {
      const failure = asError(error)
      try {
        const fallback = await this.open(fallbackConfig)
        this.state = fallback
        return { ok: false, active: fallback.active, interrupted: true, error: failure }
      } catch (fallbackError) {
        this.onRuntimeError(asError(fallbackError))
        return { ok: false, interrupted: true, error: failure }
      }
    }
  }

  private async open(config: ResolvedGatewayConfig): Promise<ListenerState> {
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
    const sockets = new Set<Duplex>()
    const protectedSockets = new WeakSet<Duplex>()
    const connectionCounts = new Map<string, number>()
    const trackSocket = (socket: Duplex): void => {
      sockets.add(socket)
      if (protectedSockets.has(socket)) return
      protectedSockets.add(socket)
      // Peer resets are connection-local and attacker-controlled; absorbing them prevents process-level errors and log floods.
      socket.on('error', () => {})
      socket.once('close', () => { sockets.delete(socket) })
    }
    server.maxConnections = MAX_CONNECTIONS
    server.maxHeadersCount = MAX_HEADERS_COUNT
    server.maxRequestsPerSocket = MAX_REQUESTS_PER_SOCKET
    server.on('connection', (socket) => {
      const ip = normalizeIp(socket.remoteAddress) ?? '<unknown>'
      const count = connectionCounts.get(ip) ?? 0
      if (count >= MAX_CONNECTIONS_PER_IP) {
        socket.destroy()
        return
      }
      connectionCounts.set(ip, count + 1)
      trackSocket(socket)
      socket.once('close', () => {
        const remaining = (connectionCounts.get(ip) ?? 1) - 1
        if (remaining <= 0) connectionCounts.delete(ip)
        else connectionCounts.set(ip, remaining)
      })
    })
    server.on('upgrade', (request, socket, head) => {
      // HTTP upgrade sockets are application-owned; install this before any write or async work.
      trackSocket(socket)
      Promise.resolve(this.handleUpgrade(request, socket, head)).catch((error: unknown) => {
        this.onRuntimeError(asError(error))
        socket.destroy()
      })
    })

    try {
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
    } catch (error) {
      for (const socket of sockets) socket.destroy()
      if (server.listening) await new Promise<void>(resolve => { server.close(() => { resolve() }) })
      throw error
    }
    server.on('error', this.onRuntimeError)
    const address = server.address() as AddressInfo
    return {
      server,
      sockets,
      connectionCounts,
      active: {
        protocol: config.tls.enabled ? 'https' : 'http',
        listenAddress: config.listenAddress,
        port: address.port,
      },
    }
  }

  async close(): Promise<void> {
    const state = this.state
    this.state = undefined
    if (state !== undefined) await this.closeState(state)
  }

  private async closeState(state: ListenerState): Promise<void> {
    const { server, sockets, connectionCounts } = state
    server.off('error', this.onRuntimeError)
    const closed = new Promise<void>((resolve) => {
      server.close(() => { resolve() })
    })
    server.closeAllConnections()
    for (const socket of sockets) socket.destroy()
    await closed
    connectionCounts.clear()
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

function isAddressInUse(error: Error): boolean {
  return 'code' in error && error.code === 'EADDRINUSE'
}
