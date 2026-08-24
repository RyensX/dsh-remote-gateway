/** Settings namespace and URL prefix shared by the Host and browser halves. */
export const SETTINGS_NAMESPACE = 'dsh-remote-gateway'
export const ROUTE_PREFIX = '/dsh-remote-gateway'

/** 暴露给已认证页内目录选择器的一个宿主机文件夹。 */
export interface RemoteDirectoryEntry {
  name: string
  path: string
  hidden: boolean
}

/** 一个有数量上限的目录层级及其宿主机祖先路径。 */
export interface RemoteDirectoryListing {
  path: string
  home: string
  crumbs: RemoteDirectoryEntry[]
  entries: RemoteDirectoryEntry[]
  truncated: boolean
}

/** 浏览器内编辑器读取的一份无宿主机路径配置文件快照。 */
export interface RemoteSettingsDocumentView {
  content: string
  format: 'yaml' | 'json'
  revision: string
}

/** User-editable TLS listener configuration. */
export interface GatewayTlsConfig {
  enabled?: boolean
  certPath?: string
  keyPath?: string
}

/** Composition and Settings document fields accepted by the plugin. */
export interface Config {
  enabled?: boolean
  listenAddress?: string
  port?: number
  passwordHash?: string
  ipAllowlist?: string[]
  allowedHosts?: string[]
  authTtlMinutes?: number
  tls?: GatewayTlsConfig
}

/** Fully resolved configuration used by the running controller. */
export interface ResolvedGatewayConfig {
  enabled: boolean
  listenAddress: string
  port?: number
  passwordHash?: string
  ipAllowlist: string[]
  allowedHosts: string[]
  authTtlMinutes: number
  tls: {
    enabled: boolean
    certPath?: string
    keyPath?: string
  }
}

/** Fields safe to expose through the authenticated management API. */
export type PublicGatewayConfig = Omit<ResolvedGatewayConfig, 'passwordHash'>

/** Listener configuration that is actually active in this process. */
export interface ActiveListenerConfig {
  protocol: 'http' | 'https'
  listenAddress: string
  port: number
}

/** One currently usable gateway URL and its locally generated QR image. */
export interface GatewayAccessAddress {
  id: string
  url: string
  label: string
  family: 'ipv4' | 'ipv6'
  interfaceName?: string
  local: boolean
  qrDataUrl: string
}

export type GatewayRuntimeStatus =
  | 'disabled'
  | 'starting'
  | 'password-required'
  | 'running'
  | 'restart-required'
  | 'failed'
  | 'stopping'

/** Sanitized failure shown in the settings UI. */
export interface PublicGatewayFailure {
  code: string
  message: string
}

/** Complete management snapshot returned to the browser. */
export interface GatewayConfigView {
  revision: number
  mode: 'gateway-authenticated' | 'local-direct'
  passwordConfigured: boolean
  desired: PublicGatewayConfig
  active?: ActiveListenerConfig
  restartRequiredFields: string[]
  accessAddresses: GatewayAccessAddress[]
  status: GatewayRuntimeStatus
  failure?: PublicGatewayFailure
}

/** One atomic settings-page save. */
export interface GatewayConfigUpdate {
  expectedRevision: number
  enabled: boolean
  listenAddress: string
  port: number
  ipAllowlist: string[]
  allowedHosts: string[]
  authTtlMinutes: number
  tls: {
    enabled: boolean
    certPath?: string
    keyPath?: string
  }
  passwordChange?: {
    currentPassword?: string
    newPassword: string
    confirmation: string
  }
}
