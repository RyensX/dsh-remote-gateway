import { isAbsolute } from 'node:path'
import z from '@deepseek-ai/schemastery'
import ipaddr from 'ipaddr.js'
import type { Config, GatewayTlsConfig, PublicGatewayConfig, ResolvedGatewayConfig } from './types.ts'
import { GatewayValidationError } from './locale.ts'

export const DEFAULT_LISTEN_ADDRESS = '127.0.0.1'
export const DEFAULT_AUTH_TTL_MINUTES = 180
export const MAX_AUTH_TTL_MINUTES = 7 * 24 * 60
export const DEFAULT_ENABLED = false

/** Cordis and Settings schema for the gateway section. */
const TlsConfigSchema = z.object({
  enabled: z.boolean().default(false),
  certPath: z.string(),
  keyPath: z.string(),
}) as z<GatewayTlsConfig>

export const ConfigSchema: z<Config> = z.object({
  enabled: z.boolean().default(DEFAULT_ENABLED),
  listenAddress: z.string().default(DEFAULT_LISTEN_ADDRESS),
  port: z.natural().min(1).max(65535),
  passwordHash: z.string().role('secret'),
  ipAllowlist: z.array(z.string()).default([]),
  allowedHosts: z.array(z.string()).default([]),
  authTtlMinutes: z.natural().min(1).max(MAX_AUTH_TTL_MINUTES).default(DEFAULT_AUTH_TTL_MINUTES),
  tls: TlsConfigSchema.default({ enabled: false }),
})

/** Fill schema defaults and validate constraints that span multiple fields. */
export function resolveConfig(value: Config): ResolvedGatewayConfig {
  const parsed = ConfigSchema(value)
  const enabled = parsed.enabled ?? DEFAULT_ENABLED
  const listenAddress = parsed.listenAddress ?? DEFAULT_LISTEN_ADDRESS
  const authTtlMinutes = parsed.authTtlMinutes ?? DEFAULT_AUTH_TTL_MINUTES
  const ipAllowlist = parsed.ipAllowlist ?? []
  const allowedHosts = parsed.allowedHosts ?? []
  const tls = parsed.tls ?? { enabled: false }

  if (!ipaddr.isValid(listenAddress)) {
    throw new GatewayValidationError(
      'INVALID_LISTEN_ADDRESS',
      `The listen address must be an IPv4 or IPv6 address: ${JSON.stringify(listenAddress)}`,
      { address: JSON.stringify(listenAddress) },
    )
  }
  const range = ipaddr.parse(listenAddress).range()
  if (range === 'multicast' || range === 'broadcast') {
    throw new GatewayValidationError(
      'UNSAFE_LISTEN_ADDRESS',
      `The listen address cannot be multicast or broadcast: ${JSON.stringify(listenAddress)}`,
      { address: JSON.stringify(listenAddress) },
    )
  }
  for (const entry of ipAllowlist) validateAllowlistEntry(entry)
  for (const host of allowedHosts) validateAllowedHost(host)
  if (tls.enabled === true) {
    if (tls.certPath === undefined || tls.keyPath === undefined) {
      throw new GatewayValidationError(
        'TLS_PATHS_REQUIRED',
        'Both certificate and private-key paths are required when HTTPS is enabled.',
      )
    }
    if (!isAbsolute(tls.certPath) || !isAbsolute(tls.keyPath)) {
      throw new GatewayValidationError(
        'TLS_PATHS_NOT_ABSOLUTE',
        'HTTPS certificate and private-key paths must be absolute.',
      )
    }
  }

  return {
    enabled,
    listenAddress,
    ...(parsed.port === undefined ? {} : { port: parsed.port }),
    ...(parsed.passwordHash === undefined ? {} : { passwordHash: parsed.passwordHash }),
    ipAllowlist: [...ipAllowlist],
    allowedHosts: [...new Set(allowedHosts.map(normalizeAllowedHost))],
    authTtlMinutes,
    tls: {
      enabled: tls.enabled ?? false,
      ...(tls.certPath === undefined ? {} : { certPath: tls.certPath }),
      ...(tls.keyPath === undefined ? {} : { keyPath: tls.keyPath }),
    },
  }
}

/** Remove the write-only password hash before a value reaches the browser. */
export function publicConfig(value: ResolvedGatewayConfig): PublicGatewayConfig {
  const { passwordHash: _passwordHash, ...safe } = value
  return safe
}

/** Validate one exact-IP or CIDR allowlist entry. */
export function validateAllowlistEntry(entry: string): void {
  if (entry.length === 0 || entry.trim() !== entry) {
    throw new GatewayValidationError(
      'ALLOWLIST_ENTRY_WHITESPACE',
      'IP allowlist entries cannot be empty or contain leading or trailing whitespace.',
    )
  }
  try {
    if (entry.includes('/')) ipaddr.parseCIDR(entry)
    else ipaddr.parse(entry)
  } catch {
    throw new GatewayValidationError(
      'INVALID_ALLOWLIST_ENTRY',
      `Invalid IP allowlist entry: ${JSON.stringify(entry)}`,
      { entry: JSON.stringify(entry) },
    )
  }
}

/** Validate one explicitly trusted Host value. */
export function validateAllowedHost(host: string): void {
  void normalizeAllowedHost(host)
}

function normalizeAllowedHost(host: string): string {
  if (host.length === 0 || host.length > 253 || host.trim() !== host) {
    throw new GatewayValidationError('INVALID_ALLOWED_HOST', `Invalid allowed Host: ${JSON.stringify(host)}`, {
      host: JSON.stringify(host),
    })
  }
  if (ipaddr.isValid(host)) {
    const parsed = ipaddr.parse(host)
    if (parsed.kind() === 'ipv6') {
      const ipv6 = parsed as ipaddr.IPv6
      if (ipv6.isIPv4MappedAddress()) return ipv6.toIPv4Address().toString()
    }
    return parsed.toString()
  }
  const labels = host.toLowerCase().split('.')
  if (labels.some(label => label.length === 0 || label.length > 63
    || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/.test(label))) {
    throw new GatewayValidationError('INVALID_ALLOWED_HOST', `Invalid allowed Host: ${JSON.stringify(host)}`, {
      host: JSON.stringify(host),
    })
  }
  return host.toLowerCase()
}
