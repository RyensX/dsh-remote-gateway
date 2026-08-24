import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { AdminRouter } from '../src/admin-router.ts'
import type { RemoteGatewayController } from '../src/controller.ts'

const session = { ip: '192.168.1.20', origin: 'http://192.168.1.10:3081', tokenDigest: 'digest' }

describe('remote directory API routing', () => {
  it('serves listings only to an authenticated gateway request with CSRF proof', async () => {
    const listRemoteDirectory = vi.fn(async (path?: string) => ({
      path: path ?? '/home/owner',
      home: '/home/owner',
      crumbs: [],
      entries: [],
      truncated: false,
    }))
    const router = new AdminRouter(controller({ listRemoteDirectory }))
    const response = responseRecorder()

    await router.handle(request('GET', '/dsh-remote-gateway/api/directories?path=%2Fwork', undefined, {
      'x-dsh-remote-gateway-csrf': 'csrf',
    }), response.value, remoteContext())

    expect(response.status()).toBe(200)
    expect(response.json()).toMatchObject({ ok: true, value: { path: '/work' } })
    expect(listRemoteDirectory).toHaveBeenCalledWith('/work')
  })

  it('rejects directory requests without CSRF proof or outside the gateway', async () => {
    const router = new AdminRouter(controller())
    const missingCsrf = responseRecorder()
    await router.handle(
      request('GET', '/dsh-remote-gateway/api/directories'),
      missingCsrf.value,
      remoteContext(),
    )
    expect(missingCsrf.status()).toBe(403)
    expect(missingCsrf.json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' })

    const local = responseRecorder()
    await router.handle(
      request('GET', '/dsh-remote-gateway/api/directories', undefined, { 'x-dsh-remote-gateway-csrf': 'csrf' }),
      local.value,
      { ...remoteContext(), mode: 'local-direct', session: undefined },
    )
    expect(local.status()).toBe(403)
    expect(local.json()).toMatchObject({ code: 'REMOTE_DIRECTORY_BROWSER_REQUIRED' })

    const unauthenticated = responseRecorder()
    await router.handle(
      request('GET', '/dsh-remote-gateway/api/directories', undefined, { 'x-dsh-remote-gateway-csrf': 'csrf' }),
      unauthenticated.value,
      { ...remoteContext(), session: undefined },
    )
    expect(unauthenticated.status()).toBe(401)
    expect(unauthenticated.json()).toMatchObject({ code: 'AUTH_REQUIRED' })
  })

  it('requires CSRF-protected JSON to create a child folder', async () => {
    const createRemoteDirectory = vi.fn(async (path: string, name: string) => `${path}/${name}`)
    const router = new AdminRouter(controller({ createRemoteDirectory }))
    const response = responseRecorder()

    await router.handle(request(
      'POST',
      '/dsh-remote-gateway/api/directories',
      JSON.stringify({ path: '/work', name: 'project' }),
      { 'content-type': 'application/json', 'x-dsh-remote-gateway-csrf': 'csrf' },
    ), response.value, remoteContext())

    expect(response.status()).toBe(200)
    expect(response.json()).toEqual({ ok: true, value: { path: '/work/project' } })
    expect(createRemoteDirectory).toHaveBeenCalledWith('/work', 'project')
  })
})

function controller(overrides: Partial<RemoteGatewayController> = {}): RemoteGatewayController {
  return {
    locale: () => 'en',
    touchSession: vi.fn(),
    verifyCsrfToken: (_ip: string, _origin: string, _session: unknown, candidate?: string) => candidate === 'csrf',
    listRemoteDirectory: async () => ({
      path: '/home/owner', home: '/home/owner', crumbs: [], entries: [], truncated: false,
    }),
    createRemoteDirectory: async (path: string, name: string) => `${path}/${name}`,
    ...overrides,
  } as unknown as RemoteGatewayController
}

function remoteContext() {
  return {
    mode: 'gateway-authenticated' as const,
    ip: session.ip,
    origin: session.origin,
    local: false,
    secure: false,
    session,
  }
}

function request(
  method: string,
  url: string,
  body?: string,
  headers: Record<string, string> = {},
): IncomingMessage {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)])
  return Object.assign(stream, { method, url, headers }) as unknown as IncomingMessage
}

function responseRecorder(): {
  value: ServerResponse
  status(): number | undefined
  json(): Record<string, unknown>
} {
  let status: number | undefined
  let body = ''
  const value = {
    headersSent: false,
    setHeader: vi.fn(),
    writeHead(code: number) {
      status = code
      this.headersSent = true
      return this
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) body += chunk.toString()
      return this
    },
    destroy: vi.fn(),
  } as unknown as ServerResponse
  return {
    value,
    status: () => status,
    json: () => JSON.parse(body) as Record<string, unknown>,
  }
}
