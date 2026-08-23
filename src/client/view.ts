import type { GatewayConfigView, GatewayRuntimeStatus, PublicGatewayConfig } from '../types.ts'

const RUNTIME_STATUSES: readonly GatewayRuntimeStatus[] = [
  'disabled',
  'starting',
  'password-required',
  'running',
  'restart-required',
  'failed',
  'stopping',
]

/**
 * 兼容尚未重启的旧 Host：旧响应没有 desired.enabled，但其监听器实际始终开启。
 * 同时强制关闭状态优先，避免界面出现“开关关闭、状态运行中”的矛盾组合。
 */
export function normalizeGatewayView(value: unknown): GatewayConfigView | undefined {
  if (!isRecord(value) || typeof value.revision !== 'number'
    || !isRuntimeStatus(value.status) || !isRecord(value.desired)
    || !Array.isArray(value.accessAddresses)) return undefined

  const desired = value.desired as unknown as PublicGatewayConfig
  const enabled = typeof value.desired.enabled === 'boolean'
    ? value.desired.enabled
    : value.status !== 'disabled'
  const allowedHosts = Array.isArray(value.desired.allowedHosts)
    && value.desired.allowedHosts.every(host => typeof host === 'string')
    ? value.desired.allowedHosts as string[]
    : []

  return {
    ...(value as unknown as GatewayConfigView),
    desired: { ...desired, enabled, allowedHosts },
    status: enabled ? value.status : 'disabled',
  }
}

function isRuntimeStatus(value: unknown): value is GatewayRuntimeStatus {
  return typeof value === 'string' && RUNTIME_STATUSES.includes(value as GatewayRuntimeStatus)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
