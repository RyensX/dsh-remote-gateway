import { describe, expect, it } from 'vitest'
import { publicConfig, resolveConfig } from '../src/config.ts'

describe('gateway config', () => {
  it('resolves the public defaults', () => {
    expect(resolveConfig({})).toEqual({
      enabled: false,
      listenAddress: '127.0.0.1',
      ipAllowlist: [],
      allowedHosts: [],
      authTtlMinutes: 180,
      tls: { enabled: false },
    })
  })

  it('allows the listener to be disabled without changing other defaults', () => {
    expect(resolveConfig({ enabled: false })).toMatchObject({
      enabled: false,
      listenAddress: '127.0.0.1',
      authTtlMinutes: 180,
    })
  })

  it('rejects malformed listener, allowlist, and TLS values', () => {
    expect(() => resolveConfig({ listenAddress: 'localhost' })).toThrow('IPv4 or IPv6')
    expect(() => resolveConfig({ ipAllowlist: ['192.168.1.0/99'] })).toThrow('Invalid IP')
    expect(() => resolveConfig({ tls: { enabled: true, certPath: 'cert.pem', keyPath: '/key.pem' } }))
      .toThrow('absolute')
    expect(() => resolveConfig({ allowedHosts: ['https://gateway.local'] })).toThrow('allowed Host')
  })

  it('normalizes and deduplicates explicitly allowed DNS hosts', () => {
    expect(resolveConfig({ allowedHosts: ['Gateway.Local', 'gateway.local', '::ffff:192.168.1.8'] }).allowedHosts)
      .toEqual(['gateway.local', '192.168.1.8'])
  })

  it('never projects the password hash into the public config', () => {
    expect(publicConfig(resolveConfig({ passwordHash: 'secret-hash' }))).not.toHaveProperty('passwordHash')
  })
})
