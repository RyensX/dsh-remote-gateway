// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GatewaySessionSnapshot, GatewaySessionSource } from '../src/client/directory-picker.tsx'
import {
  GatewayRemoteSettingsDocumentApi, GatewaySettingsDocumentHost,
} from '../src/client/settings-document-editor.tsx'
import type { RemoteSettingsDocumentApi, SettingsDocumentLocaleKey } from '../src/client/settings-document-editor.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (globalThis as typeof globalThis & { __DSH_REMOTE_GATEWAY_BRIDGE__?: unknown })
    .__DSH_REMOTE_GATEWAY_BRIDGE__
})

const first = { content: 'theme:\n  mode: dark\n', format: 'yaml' as const, revision: 'a'.repeat(64) }
const t = (key: SettingsDocumentLocaleKey): string => key

describe('remote settings document editor', () => {
  it('opens through the preboot bridge and saves the browser draft', async () => {
    const api: RemoteSettingsDocumentApi = {
      read: vi.fn(async () => first),
      write: vi.fn(async content => ({ ...first, content, revision: 'b'.repeat(64) })),
    }
    render(<GatewaySettingsDocumentHost api={api} t={t} />)
    const bridge = (globalThis as typeof globalThis & {
      __DSH_REMOTE_GATEWAY_BRIDGE__?: { openSettingsDocument?: () => void }
    }).__DSH_REMOTE_GATEWAY_BRIDGE__

    await act(async () => { bridge?.openSettingsDocument?.() })
    const editor = await screen.findByRole('textbox', { name: 'settingsDocumentTitle' })
    fireEvent.change(editor, { target: { value: 'theme:\n  mode: light\n' } })
    fireEvent.click(screen.getByRole('button', { name: 'settingsDocumentSave' }))

    await waitFor(() => {
      expect(api.write).toHaveBeenCalledWith('theme:\n  mode: light\n', 'a'.repeat(64))
      expect(screen.getByRole('status').textContent).toBe('settingsDocumentSaved')
    })
  })

  it('binds read and write calls to the current remote CSRF token', async () => {
    const session = new SessionSource({ mode: 'gateway-authenticated', csrfToken: 'csrf-token' })
    const fetch = vi.fn(async () => ({
      status: 200,
      ok: true,
      json: async () => ({ ok: true, value: first }),
    } as Response))
    vi.stubGlobal('fetch', fetch)
    const api = new GatewayRemoteSettingsDocumentApi(session)

    await api.read()
    await api.write(first.content, first.revision)

    expect(fetch).toHaveBeenNthCalledWith(1, '/dsh-remote-gateway/api/settings-document', expect.objectContaining({
      credentials: 'same-origin',
      headers: { 'x-dsh-remote-gateway-csrf': 'csrf-token' },
    }))
    expect(fetch).toHaveBeenNthCalledWith(2, '/dsh-remote-gateway/api/settings-document', expect.objectContaining({
      method: 'PUT',
      headers: expect.objectContaining({ 'x-dsh-remote-gateway-csrf': 'csrf-token' }),
    }))
  })
})

class SessionSource implements GatewaySessionSource {
  constructor(private readonly snapshot: GatewaySessionSnapshot) {}

  subscribe(): () => void {
    return () => {}
  }

  getSnapshot(): GatewaySessionSnapshot {
    return this.snapshot
  }

  refresh(): Promise<void> {
    return Promise.resolve()
  }
}
