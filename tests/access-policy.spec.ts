import { describe, expect, it } from 'vitest'
import { AccessPolicy, isLocalAddress, normalizeIp } from '../src/access-policy.ts'

describe('IP access policy', () => {
  it('normalizes IPv4-mapped IPv6 addresses', () => {
    expect(normalizeIp('::ffff:192.168.1.8')).toBe('192.168.1.8')
  })

  it('supports exact IPv4/IPv6 and CIDR entries', () => {
    const policy = new AccessPolicy(['192.168.10.0/24', 'fd00::/8', '10.0.0.7'])
    expect(policy.isAllowed('192.168.10.42')).toBe(true)
    expect(policy.isAllowed('192.168.11.42')).toBe(false)
    expect(policy.isAllowed('fd00::1234')).toBe(true)
    expect(policy.isAllowed('10.0.0.7')).toBe(true)
    expect(policy.isAllowed('10.0.0.8')).toBe(false)
  })

  it('treats an empty list as unrestricted and recognizes loopback as local', () => {
    expect(new AccessPolicy([]).isAllowed('203.0.113.9')).toBe(true)
    expect(isLocalAddress('127.0.0.1')).toBe(true)
    expect(isLocalAddress('::1')).toBe(true)
  })
})

