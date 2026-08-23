import { describe, expect, it } from 'vitest'
import { normalizeGatewayView } from '../src/client/view.ts'

function viewWith(desired: Record<string, unknown>, status: string) {
  return {
    revision: 3,
    mode: 'local-direct',
    passwordConfigured: true,
    desired: {
      listenAddress: '0.0.0.0',
      port: 3081,
      ipAllowlist: [],
      allowedHosts: [],
      authTtlMinutes: 180,
      tls: { enabled: false },
      ...desired,
    },
    active: { protocol: 'http', listenAddress: '0.0.0.0', port: 3081 },
    restartRequiredFields: [],
    accessAddresses: [],
    status,
  }
}

describe('gateway settings view normalization', () => {
  it('treats an active legacy Host without desired.enabled as enabled', () => {
    const view = normalizeGatewayView(viewWith({}, 'running'))

    expect(view?.desired.enabled).toBe(true)
    expect(view?.status).toBe('running')
  })

  it('never exposes running when the persisted switch is disabled', () => {
    const view = normalizeGatewayView(viewWith({ enabled: false }, 'running'))

    expect(view?.desired.enabled).toBe(false)
    expect(view?.status).toBe('disabled')
  })

  it('rejects an unknown runtime status', () => {
    expect(normalizeGatewayView(viewWith({ enabled: true }, 'mystery'))).toBeUndefined()
  })
})
