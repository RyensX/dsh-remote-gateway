// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GatewayDirectoryFlow, GatewayRemoteDirectoryApi, normalizeDirectoryListing,
} from '../src/client/directory-picker.tsx'
import type {
  DirectoryPickerLocaleKey, GatewaySessionSnapshot, GatewaySessionSource, RemoteDirectoryApi,
} from '../src/client/directory-picker.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

class SessionSource implements GatewaySessionSource {
  private listeners = new Set<() => void>()

  constructor(private snapshot: GatewaySessionSnapshot) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  readonly getSnapshot = (): GatewaySessionSnapshot => this.snapshot

  refresh(): Promise<void> {
    return Promise.resolve()
  }

  set(snapshot: GatewaySessionSnapshot): void {
    this.snapshot = snapshot
    for (const listener of this.listeners) listener()
  }
}

const listing = {
  path: '/home/owner',
  home: '/home/owner',
  crumbs: [
    { name: '/', path: '/', hidden: false },
    { name: 'home', path: '/home', hidden: false },
    { name: 'owner', path: '/home/owner', hidden: false },
  ],
  entries: [
    { name: '.private', path: '/home/owner/.private', hidden: true },
    { name: 'project', path: '/home/owner/project', hidden: false },
  ],
  truncated: false,
} as const

const t = (key: DirectoryPickerLocaleKey): string => key

describe('gateway project directory flow', () => {
  it('keeps local project creation on the native host picker', async () => {
    const session = new SessionSource({ mode: 'local-direct', csrfToken: 'local' })
    const pickLocal = vi.fn(async () => '/local/project')
    const onPicked = vi.fn()
    render(<GatewayDirectoryFlow
      open
      busy={false}
      gatewaySession={session}
      directoryApi={api()}
      pickLocal={pickLocal}
      t={t}
      onPicked={onPicked}
      onCancel={vi.fn()}
      onError={vi.fn()}
    />)

    await waitFor(() => { expect(onPicked).toHaveBeenCalledWith('/local/project') })
    expect(pickLocal).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders the plugin browser remotely and returns the selected host folder', async () => {
    const session = new SessionSource({ mode: 'gateway-authenticated', csrfToken: 'remote' })
    const directoryApi = api()
    const onPicked = vi.fn()
    render(<GatewayDirectoryFlow
      open
      busy={false}
      gatewaySession={session}
      directoryApi={directoryApi}
      pickLocal={vi.fn(async () => '/must-not-open')}
      t={t}
      onPicked={onPicked}
      onCancel={vi.fn()}
      onError={vi.fn()}
    />)

    await screen.findByRole('dialog', { name: 'directoryTitle' })
    expect(screen.queryByText('.private')).toBeNull()
    fireEvent.click(screen.getByText('project'))
    fireEvent.click(screen.getByText('directorySelect'))

    expect(onPicked).toHaveBeenCalledWith('/home/owner/project')
    expect(directoryApi.list).toHaveBeenCalledWith(undefined, expect.any(AbortSignal))
  })

  it('creates a folder remotely and leaves the refreshed picker interactive', async () => {
    const session = new SessionSource({ mode: 'gateway-authenticated', csrfToken: 'remote' })
    const directoryApi = api()
    render(<GatewayDirectoryFlow
      open
      busy={false}
      gatewaySession={session}
      directoryApi={directoryApi}
      pickLocal={vi.fn(async () => null)}
      t={t}
      onPicked={vi.fn()}
      onCancel={vi.fn()}
      onError={vi.fn()}
    />)

    await screen.findByRole('dialog', { name: 'directoryTitle' })
    fireEvent.click(screen.getByText('directoryNewFolder'))
    fireEvent.change(screen.getByLabelText('directoryFolderName'), { target: { value: 'fresh' } })
    fireEvent.click(screen.getByText('directoryCreate'))

    await waitFor(() => {
      expect(directoryApi.createDirectory).toHaveBeenCalledWith('/home/owner', 'fresh')
      expect(directoryApi.list).toHaveBeenLastCalledWith('/home/owner/fresh', expect.any(AbortSignal))
    })
    expect((screen.getByText('directorySelect') as HTMLButtonElement).disabled).toBe(false)
  })

  it('waits for the session probe before choosing a flow', async () => {
    const session = new SessionSource({})
    const pickLocal = vi.fn(async () => null)
    const view = render(<GatewayDirectoryFlow
      open
      busy={false}
      gatewaySession={session}
      directoryApi={api()}
      pickLocal={pickLocal}
      t={t}
      onPicked={vi.fn()}
      onCancel={vi.fn()}
      onError={vi.fn()}
    />)
    expect(view.container.innerHTML).toBe('')

    await act(async () => { session.set({ mode: 'local-direct', csrfToken: 'local' }) })
    await waitFor(() => { expect(pickLocal).toHaveBeenCalledOnce() })
  })
})

describe('directory response normalization', () => {
  it('rejects malformed host rows before rendering them', () => {
    expect(normalizeDirectoryListing(listing)).toEqual(listing)
    expect(normalizeDirectoryListing({ ...listing, entries: [{ name: 'bad' }] })).toBeUndefined()
  })
})

describe('gateway directory API client', () => {
  it('binds listing requests to the current remote CSRF token', async () => {
    const session = new SessionSource({ mode: 'gateway-authenticated', csrfToken: 'csrf-token' })
    const fetch = vi.fn(async () => ({
      status: 200,
      ok: true,
      json: async () => ({ ok: true, value: listing }),
    } as Response))
    vi.stubGlobal('fetch', fetch)

    await expect(new GatewayRemoteDirectoryApi(session).list('/home/owner/project')).resolves.toMatchObject({
      path: '/home/owner',
    })
    expect(fetch).toHaveBeenCalledWith(
      '/dsh-remote-gateway/api/directories?path=%2Fhome%2Fowner%2Fproject',
      expect.objectContaining({
        credentials: 'same-origin',
        headers: { 'x-dsh-remote-gateway-csrf': 'csrf-token' },
      }),
    )
  })
})

function api(): RemoteDirectoryApi & { list: ReturnType<typeof vi.fn>; createDirectory: ReturnType<typeof vi.fn> } {
  return {
    list: vi.fn(async () => ({
      ...listing,
      crumbs: [...listing.crumbs],
      entries: [...listing.entries],
    })),
    createDirectory: vi.fn(async (path: string, name: string) => `${path}/${name}`),
  }
}
