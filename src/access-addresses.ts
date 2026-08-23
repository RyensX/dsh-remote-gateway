import { createHash } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import ipaddr from 'ipaddr.js'
import QRCode from 'qrcode'
import type { ActiveListenerConfig, GatewayAccessAddress } from './types.ts'

interface AddressCandidate {
  address: string
  family: 'ipv4' | 'ipv6'
  interfaceName?: string
  local: boolean
  rank: number
}

function urlHost(candidate: AddressCandidate): string {
  return candidate.family === 'ipv6' ? `[${candidate.address}]` : candidate.address
}

function candidates(active: ActiveListenerConfig): AddressCandidate[] {
  if (active.listenAddress !== '0.0.0.0' && active.listenAddress !== '::') {
    const parsed = ipaddr.parse(active.listenAddress)
    return [{
      address: parsed.toString(),
      family: parsed.kind(),
      local: parsed.range() === 'loopback',
      rank: parsed.range() === 'loopback' ? 4 : parsed.kind() === 'ipv4' ? 1 : 3,
    }]
  }

  const wantFamily = active.listenAddress === '0.0.0.0' ? 'IPv4' : 'IPv6'
  const found: AddressCandidate[] = []
  for (const [interfaceName, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== wantFamily || entry.internal) continue
      const parsed = ipaddr.parse(entry.address)
      const range = parsed.range()
      if (range === 'multicast' || range === 'linkLocal' || range === 'unspecified') continue
      found.push({
        address: parsed.toString(),
        family: parsed.kind(),
        interfaceName,
        local: false,
        rank: parsed.kind() === 'ipv4' && range === 'private' ? 1 : parsed.kind() === 'ipv4' ? 2 : 3,
      })
    }
  }
  found.push(active.listenAddress === '0.0.0.0'
    ? { address: '127.0.0.1', family: 'ipv4', local: true, rank: 4 }
    : { address: '::1', family: 'ipv6', local: true, rank: 4 })
  return found
}

/** Build current, actually reachable URLs; pending settings never enter this list. */
export async function buildAccessAddresses(active: ActiveListenerConfig): Promise<GatewayAccessAddress[]> {
  const deduplicated = new Map<string, AddressCandidate>()
  for (const candidate of candidates(active)) deduplicated.set(candidate.address, candidate)
  const ordered = [...deduplicated.values()].sort((left, right) =>
    left.rank - right.rank || (left.interfaceName ?? '').localeCompare(right.interfaceName ?? ''))
  return Promise.all(ordered.map(async (candidate) => {
    const url = `${active.protocol}://${urlHost(candidate)}:${String(active.port)}/`
    const svg = await QRCode.toString(url, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      color: { dark: '#111827', light: '#ffffff' },
    })
    return {
      id: createHash('sha256').update(url).digest('hex').slice(0, 16),
      url,
      // API 默认使用英文；设置页会根据当前 DSH 语言实时生成展示标签。
      label: candidate.local ? 'Local' : `LAN${candidate.interfaceName === undefined ? '' : ` · ${candidate.interfaceName}`}`,
      family: candidate.family,
      ...(candidate.interfaceName === undefined ? {} : { interfaceName: candidate.interfaceName }),
      local: candidate.local,
      qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
    }
  }))
}
