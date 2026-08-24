import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { AdminRouter } from '../src/admin-router.ts'
import type { RemoteGatewayController } from '../src/controller.ts'

const session = { ip: '192.168.1.20', origin: 'http://192.168.1.10:3081', tokenDigest: 'digest' }
const documentView = { content: 'theme:\n  mode: dark\n', format: 'yaml' as const, revision: 'a'.repeat(64) }

describe('remote settings-document API routing', () => {
  it('reads and writes only through an authenticated remote session with CSRF proof', async () => {
    const readRemoteSettingsDocument = vi.fn(async () => documentView)
    const writeRemoteSettingsDocument = vi.fn(async (content: string) => ({
      ...documentView,
      content,
      revision: 'b'.repeat(64),
    }))
    const router = new AdminRouter(controller({ readRemoteSettingsDocument, writeRemoteSettingsDocument }))

    const read = responseRecorder()
    await router.handle(request('GET', '/dsh-remote-gateway/api/settings-document', undefined, {
      'x-dsh-remote-gateway-csrf': 'csrf',
    }), read.value, remoteContext())
    expect(read.status()).toBe(200)
    expect(read.json()).toMatchObject({ ok: true, value: documentView })

    const write = responseRecorder()
    await router.handle(request('PUT', '/dsh-remote-gateway/api/settings-document', JSON.stringify({
      content: 'theme:\n  mode: light\n',
      expectedRevision: 'a'.repeat(64),
    }), {
      'content-type': 'application/json',
      'x-dsh-remote-gateway-csrf': 'csrf',
    }), write.value, remoteContext())
    expect(write.status()).toBe(200)
    expect(writeRemoteSettingsDocument).toHaveBeenCalledWith('theme:\n  mode: light\n', 'a'.repeat(64))
  })

  it('does not replace the native local open-document behavior', async () => {
    const router = new AdminRouter(controller())
    const local = responseRecorder()
    await router.handle(request('GET', '/dsh-remote-gateway/api/settings-document', undefined, {
      'x-dsh-remote-gateway-csrf': 'csrf',
    }), local.value, { ...remoteContext(), mode: 'local-direct', session: undefined })

    expect(local.status()).toBe(403)
    expect(local.json()).toMatchObject({ code: 'REMOTE_SETTINGS_EDITOR_REQUIRED' })
  })

  it('rejects missing proof and malformed optimistic revisions', async () => {
    const router = new AdminRouter(controller())
    const missingProof = responseRecorder()
    await router.handle(
      request('GET', '/dsh-remote-gateway/api/settings-document'),
      missingProof.value,
      remoteContext(),
    )
    expect(missingProof.status()).toBe(403)

    const malformed = responseRecorder()
    await router.handle(request('PUT', '/dsh-remote-gateway/api/settings-document', JSON.stringify({
      content: '{}', expectedRevision: 'stale',
    }), {
      'content-type': 'application/json',
      'x-dsh-remote-gateway-csrf': 'csrf',
    }), malformed.value, remoteContext())
    expect(malformed.status()).toBe(400)
    expect(malformed.json()).toMatchObject({ code: 'INVALID_SETTINGS_DOCUMENT_UPDATE' })
  })
})

function controller(overrides: Partial<RemoteGatewayController> = {}): RemoteGatewayController {
  return {
    locale: () => 'en',
    touchSession: vi.fn(),
    verifyCsrfToken: (_ip: string, _origin: string, _session: unknown, candidate?: string) => candidate === 'csrf',
    readRemoteSettingsDocument: async () => documentView,
    writeRemoteSettingsDocument: async () => documentView,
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
