import { describe, expect, it } from 'vitest'
import { buildAccessAddresses } from '../src/access-addresses.ts'

describe('gateway access address catalog', () => {
  it('generates an exact IPv4 URL and an offline SVG QR image', async () => {
    const addresses = await buildAccessAddresses({ protocol: 'http', listenAddress: '192.168.1.20', port: 43210 })
    expect(addresses).toHaveLength(1)
    expect(addresses[0]?.url).toBe('http://192.168.1.20:43210/')
    expect(addresses[0]?.qrDataUrl).toMatch(/^data:image\/svg\+xml;base64,/)
  })

  it('brackets IPv6 literals and includes loopback for a wildcard listener', async () => {
    const explicit = await buildAccessAddresses({ protocol: 'https', listenAddress: 'fd00::8', port: 8443 })
    expect(explicit[0]?.url).toBe('https://[fd00::8]:8443/')
    const wildcard = await buildAccessAddresses({ protocol: 'http', listenAddress: '0.0.0.0', port: 40000 })
    expect(wildcard.some(address => address.url === 'http://127.0.0.1:40000/' && address.local)).toBe(true)
  })
})

