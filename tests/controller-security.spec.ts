import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  gatewayRequestOrigin, isBlockedRemoteNativePath, safeNext, trustedBrowserRequest,
} from '../src/controller.ts'

function mockRequest(
  headers: IncomingHttpHeaders,
  options: { method?: string; url?: string; localPort?: number; encrypted?: boolean } = {},
): IncomingMessage {
  return {
    headers,
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    socket: {
      localPort: options.localPort ?? 3080,
      encrypted: options.encrypted ?? false,
    },
  } as unknown as IncomingMessage
}

describe('gateway request trust boundary', () => {
  it('accepts only a local-address Host on the real listener port', () => {
    expect(gatewayRequestOrigin(mockRequest({ host: '127.0.0.1:3080' })))
      .toBe('http://127.0.0.1:3080')
    expect(gatewayRequestOrigin(mockRequest({ host: 'evil.example:3080' }))).toBeUndefined()
    expect(gatewayRequestOrigin(mockRequest({ host: 'gateway.local:3080' }), ['gateway.local']))
      .toBe('http://gateway.local:3080')
    expect(gatewayRequestOrigin(mockRequest({ host: '127.0.0.1:4080' }))).toBeUndefined()
    expect(gatewayRequestOrigin(mockRequest({ host: '127.0.0.1:3080#evil' }))).toBeUndefined()
    expect(gatewayRequestOrigin(mockRequest(
      { host: '127.0.0.1:3080' },
      { url: 'http://evil.example/' },
    ))).toBeUndefined()
  })

  it('rejects same-site but cross-origin fetches and websocket handshakes', () => {
    const expected = 'http://127.0.0.1:3080'
    expect(trustedBrowserRequest(mockRequest({
      host: '127.0.0.1:3080',
      origin: expected,
      'sec-fetch-site': 'same-origin',
    }), expected, false)).toBe(true)
    expect(trustedBrowserRequest(mockRequest({
      host: '127.0.0.1:3080',
      origin: expected,
      'sec-fetch-site': 'same-site',
    }), expected, false)).toBe(true)
    expect(trustedBrowserRequest(mockRequest({
      host: '127.0.0.1:3080',
      origin: 'http://127.0.0.1:8080',
      'sec-fetch-site': 'same-site',
    }), expected, false)).toBe(false)
    expect(trustedBrowserRequest(mockRequest({
      host: '127.0.0.1:3080',
      origin: 'http://attacker.example',
      'sec-fetch-site': 'cross-site',
    }), expected, true)).toBe(false)
  })

  it('still permits a safe top-level navigation from another site', () => {
    const request = mockRequest({
      host: '127.0.0.1:3080',
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    })
    expect(trustedBrowserRequest(request, 'http://127.0.0.1:3080', false)).toBe(true)
    expect(trustedBrowserRequest(mockRequest({
      host: '127.0.0.1:3080',
      origin: 'null',
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    }), 'http://127.0.0.1:3080', false)).toBe(true)
  })

  it('uses an exact Referer for same-site GET requests without Origin', () => {
    const expected = 'http://127.0.0.1:3080'
    expect(trustedBrowserRequest(mockRequest({
      host: '127.0.0.1:3080',
      referer: `${expected}/workspace`,
      'sec-fetch-site': 'same-site',
      'sec-fetch-dest': 'script',
    }), expected, false)).toBe(true)
    expect(trustedBrowserRequest(mockRequest({
      host: '127.0.0.1:3080',
      referer: 'http://127.0.0.1:8080/attacker',
      'sec-fetch-site': 'same-site',
      'sec-fetch-dest': 'script',
    }), expected, false)).toBe(false)
  })
})

describe('post-login redirect validation', () => {
  it('keeps ordinary same-origin paths', () => {
    expect(safeNext('/workspace?q=1#result')).toBe('/workspace?q=1#result')
  })

  it('rejects backslash, encoded-backslash, and management-route redirects', () => {
    expect(safeNext('/\\evil.example')).toBe('/')
    expect(safeNext('/%5C%5Cevil.example')).toBe('/')
    expect(safeNext('//evil.example')).toBe('/')
    expect(safeNext('/dsh-remote-gateway/api/config')).toBe('/')
  })
})

describe('remote native-operation replacement', () => {
  it('blocks only the native settings-document opener handled by the in-page editor', () => {
    expect(isBlockedRemoteNativePath('/api/settings.openDocument')).toBe(true)
    expect(isBlockedRemoteNativePath('/api/host.pickDirectory')).toBe(true)
    expect(isBlockedRemoteNativePath('/api/settings.describe')).toBe(false)
    expect(isBlockedRemoteNativePath('/dsh-remote-gateway/api/settings-document')).toBe(false)
  })
})
