import { networkInterfaces } from 'node:os'
import ipaddr from 'ipaddr.js'

type Address = ipaddr.IPv4 | ipaddr.IPv6

interface CompiledRange {
  address: Address
  prefix: number
}

const LOCAL_INTERFACE_CACHE_MS = 5_000
let localInterfaceCache = new Set<string>()
let localInterfaceCacheExpiresAt = 0

function normalizeAddressObject(parsed: Address): Address {
  if (parsed.kind() !== 'ipv6') return parsed
  const ipv6 = parsed as ipaddr.IPv6
  return ipv6.isIPv4MappedAddress() ? ipv6.toIPv4Address() : ipv6
}

/** Normalize Node socket addresses, including IPv4-mapped IPv6. */
export function normalizeIp(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  try {
    const parsed = ipaddr.parse(value)
    const normalized = normalizeAddressObject(parsed)
    return normalized.toString()
  } catch {
    return undefined
  }
}

function normalizedAddress(value: string): Address {
  const parsed = ipaddr.parse(value)
  return normalizeAddressObject(parsed)
}

function compile(entry: string): CompiledRange {
  if (!entry.includes('/')) {
    const address = normalizedAddress(entry)
    return { address, prefix: address.kind() === 'ipv4' ? 32 : 128 }
  }
  const [rawAddress, prefix] = ipaddr.parseCIDR(entry)
  const address = normalizeAddressObject(rawAddress)
  return { address, prefix: address.kind() === 'ipv4' && rawAddress.kind() === 'ipv6' ? Math.max(0, prefix - 96) : prefix }
}

/** Admission policy over the socket's real peer IP. */
export class AccessPolicy {
  private ranges: CompiledRange[] = []

  constructor(entries: readonly string[]) {
    this.update(entries)
  }

  update(entries: readonly string[]): void {
    this.ranges = entries.map(compile)
  }

  isAllowed(ip: string): boolean {
    if (this.ranges.length === 0) return true
    const address = normalizedAddress(ip)
    return this.ranges.some(range => range.address.kind() === address.kind()
      && address.match(range.address, range.prefix))
  }
}

/** Whether a socket peer belongs to this machine and may initialize the first password. */
export function isLocalAddress(ip: string): boolean {
  const address = normalizedAddress(ip)
  if (address.range() === 'loopback') return true
  const now = Date.now()
  if (localInterfaceCacheExpiresAt <= now) {
    const refreshed = new Set<string>()
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries ?? []) {
        const normalized = normalizeIp(entry.address)
        if (normalized !== undefined) refreshed.add(normalized)
      }
    }
    localInterfaceCache = refreshed
    localInterfaceCacheExpiresAt = now + LOCAL_INTERFACE_CACHE_MS
  }
  return localInterfaceCache.has(address.toString())
}
