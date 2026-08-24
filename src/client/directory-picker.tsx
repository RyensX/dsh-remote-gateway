import {
  useCallback, useEffect, useRef, useState, useSyncExternalStore,
} from 'react'
import type { FormEvent, MouseEvent, ReactElement } from 'react'
import type { RemoteDirectoryEntry, RemoteDirectoryListing } from '../types.ts'
import { ROUTE_PREFIX } from '../types.ts'

export type DirectoryPickerLocaleKey =
  | 'directoryTitle'
  | 'directoryHome'
  | 'directoryPath'
  | 'directoryGo'
  | 'directoryNewFolder'
  | 'directoryFolderName'
  | 'directoryCreate'
  | 'directoryCancel'
  | 'directorySelect'
  | 'directoryLoading'
  | 'directoryEmpty'
  | 'directoryShowHidden'
  | 'directoryTruncated'
  | 'directoryLoadFailed'
  | 'directoryCreateFailed'

export interface GatewaySessionSnapshot {
  mode?: 'gateway-authenticated' | 'local-direct'
  csrfToken?: string
}

export interface GatewaySessionSource {
  subscribe(listener: () => void): () => void
  getSnapshot(): GatewaySessionSnapshot
  refresh(): Promise<void>
}

export interface DirectoryFlowOwnerProps {
  open: boolean
  busy: boolean
  onPicked(path: string): void
  onCancel(): void
  onError(message: string): void
}

export interface GatewayDirectoryFlowInjected {
  gatewaySession: GatewaySessionSource
  directoryApi: RemoteDirectoryApi
  pickLocal(): Promise<string | null>
  t(key: DirectoryPickerLocaleKey): string
}

export interface RemoteDirectoryApi {
  list(path?: string, signal?: AbortSignal): Promise<RemoteDirectoryListing>
  createDirectory(path: string, name: string): Promise<string>
}

/** 调用网关目录接口的已认证同源客户端。 */
export class GatewayRemoteDirectoryApi implements RemoteDirectoryApi {
  constructor(private readonly session: GatewaySessionSource) {}

  async list(path?: string, signal?: AbortSignal): Promise<RemoteDirectoryListing> {
    const csrfToken = await this.remoteCsrfToken()
    const query = path === undefined ? '' : `?path=${encodeURIComponent(path)}`
    const response = await fetch(`${ROUTE_PREFIX}/api/directories${query}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'x-dsh-remote-gateway-csrf': csrfToken },
      ...(signal === undefined ? {} : { signal }),
    })
    const value = await readApiValue(response)
    const listing = normalizeDirectoryListing(value)
    if (listing === undefined) throw new DirectoryApiError('The gateway returned an invalid folder listing.')
    return listing
  }

  async createDirectory(path: string, name: string): Promise<string> {
    const csrfToken = await this.remoteCsrfToken()
    const response = await fetch(`${ROUTE_PREFIX}/api/directories`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        'x-dsh-remote-gateway-csrf': csrfToken,
      },
      body: JSON.stringify({ path, name }),
    })
    const value = await readApiValue(response)
    if (!isRecord(value) || typeof value.path !== 'string') {
      throw new DirectoryApiError('The gateway returned an invalid created folder.')
    }
    return value.path
  }

  private async remoteCsrfToken(): Promise<string> {
    let snapshot = this.session.getSnapshot()
    if (snapshot.mode !== 'gateway-authenticated' || snapshot.csrfToken === undefined) {
      await this.session.refresh()
      snapshot = this.session.getSnapshot()
    }
    if (snapshot.mode !== 'gateway-authenticated' || snapshot.csrfToken === undefined) {
      throw new DirectoryApiError('Remote gateway authentication is unavailable.')
    }
    return snapshot.csrfToken
  }
}

class DirectoryApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DirectoryApiError'
  }
}

/** 根据访问模式，让同一个 DSH 创建入口在本机原生流程和远程页内流程之间切换。 */
export function GatewayDirectoryFlow(
  props: DirectoryFlowOwnerProps & GatewayDirectoryFlowInjected,
): ReactElement | null {
  const snapshot = useSyncExternalStore(
    props.gatewaySession.subscribe,
    props.gatewaySession.getSnapshot,
    props.gatewaySession.getSnapshot,
  )
  useEffect(() => {
    if (props.open && snapshot.mode === undefined) void props.gatewaySession.refresh()
  }, [props.open, props.gatewaySession, snapshot.mode])
  if (snapshot.mode === 'gateway-authenticated') {
    return <RemoteDirectoryPicker {...props} api={props.directoryApi} />
  }
  if (snapshot.mode === 'local-direct') {
    return <NativeDirectoryPicker {...props} pick={props.pickLocal} />
  }
  return null
}

/** 无界面的本机流程，继续调用 DSH 原有的宿主机系统选择器。 */
function NativeDirectoryPicker(
  props: DirectoryFlowOwnerProps & { pick(): Promise<string | null> },
): ReactElement | null {
  const armed = useRef(false)
  const alive = useRef(true)
  const outcome = useRef(props)
  outcome.current = props

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    if (!props.open) {
      armed.current = false
      return
    }
    if (armed.current) return
    armed.current = true
    props.pick().then(
      (path) => {
        if (!alive.current) return
        if (path === null) outcome.current.onCancel()
        else outcome.current.onPicked(path)
      },
      (error: unknown) => {
        if (alive.current) outcome.current.onError(messageOf(error))
      },
    )
  }, [props.open, props.pick])
  return null
}

function RemoteDirectoryPicker(
  props: DirectoryFlowOwnerProps & GatewayDirectoryFlowInjected & { api: RemoteDirectoryApi },
): ReactElement | null {
  const [listing, setListing] = useState<RemoteDirectoryListing>()
  const [selectedPath, setSelectedPath] = useState<string>()
  const [pathDraft, setPathDraft] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [creating, setCreating] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string>()
  const requestGeneration = useRef(0)
  const requestController = useRef<AbortController>()

  const navigate = useCallback(async (path?: string): Promise<void> => {
    requestController.current?.abort()
    const controller = new AbortController()
    requestController.current = controller
    const generation = ++requestGeneration.current
    setCreating(false)
    setCreateError(undefined)
    setLoading(true)
    setError(undefined)
    try {
      const next = await props.api.list(path, controller.signal)
      if (generation !== requestGeneration.current) return
      setListing(next)
      setPathDraft(next.path)
      setSelectedPath(undefined)
    } catch (failure: unknown) {
      if (generation !== requestGeneration.current || isAbort(failure)) return
      setError(failure instanceof DirectoryApiError ? failure.message : props.t('directoryLoadFailed'))
    } finally {
      if (generation === requestGeneration.current) setLoading(false)
    }
  }, [props.api, props.t])

  useEffect(() => {
    if (props.open) {
      setShowHidden(false)
      setCreating(false)
      setFolderName('')
      setCreateBusy(false)
      setCreateError(undefined)
      void navigate()
      return
    }
    requestGeneration.current += 1
    requestController.current?.abort()
    requestController.current = undefined
    setListing(undefined)
    setSelectedPath(undefined)
    setLoading(false)
  }, [props.open, navigate])

  useEffect(() => () => {
    requestGeneration.current += 1
    requestController.current?.abort()
  }, [])

  useEffect(() => {
    if (!props.open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (creating) {
        if (createBusy) return
        setCreating(false)
        setCreateError(undefined)
      } else if (!props.busy && !createBusy) {
        props.onCancel()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [props.open, props.busy, props.onCancel, creating, createBusy])

  if (!props.open) return null

  const entries = listing?.entries.filter(entry => showHidden || !entry.hidden) ?? []
  const selected = listing?.entries.find(entry => entry.path === selectedPath)
  const unavailable = props.busy || loading || createBusy

  const submitPath = (event: FormEvent): void => {
    event.preventDefault()
    const path = pathDraft.trim()
    if (path !== '') void navigate(path)
  }

  const submitFolder = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (listing === undefined || unavailable) return
    const name = folderName.trim()
    if (name === '') return
    const generation = requestGeneration.current
    setCreateBusy(true)
    setCreateError(undefined)
    try {
      const created = await props.api.createDirectory(listing.path, name)
      if (generation !== requestGeneration.current) return
      setCreating(false)
      setFolderName('')
      setCreateBusy(false)
      await navigate(created)
    } catch (failure: unknown) {
      if (generation !== requestGeneration.current) return
      setCreateError(failure instanceof DirectoryApiError ? failure.message : props.t('directoryCreateFailed'))
    } finally {
      if (generation === requestGeneration.current) setCreateBusy(false)
    }
  }

  const dismiss = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget && !props.busy && !createBusy) props.onCancel()
  }

  return <div className="drg-directory-mask" onMouseDown={dismiss}>
    <section className="drg-directory-dialog" role="dialog" aria-modal="true" aria-label={props.t('directoryTitle')}>
      <header className="drg-directory-header">
        <div>
          <h2>{props.t('directoryTitle')}</h2>
          <p>{listing?.path ?? props.t('directoryLoading')}</p>
        </div>
        <button type="button" className="drg-directory-close" disabled={props.busy || createBusy} aria-label={props.t('directoryCancel')} onClick={props.onCancel}>×</button>
      </header>

      <nav className="drg-directory-crumbs" aria-label={props.t('directoryPath')}>
        {listing?.crumbs.map((crumb, index) => <span key={crumb.path}>
          {index > 0 && <b aria-hidden="true">›</b>}
          <button type="button" disabled={unavailable} onClick={() => { void navigate(crumb.path) }}>
            {crumb.path === listing.home ? props.t('directoryHome') : crumb.name}
          </button>
        </span>)}
      </nav>

      <form className="drg-directory-path" onSubmit={submitPath}>
        <label htmlFor="drg-directory-path-input">{props.t('directoryPath')}</label>
        <div>
          <input
            id="drg-directory-path-input"
            value={pathDraft}
            disabled={unavailable}
            spellCheck={false}
            onChange={event => { setPathDraft(event.target.value) }}
          />
          <button type="submit" disabled={unavailable || pathDraft.trim() === ''}>{props.t('directoryGo')}</button>
        </div>
      </form>

      <div className="drg-directory-level" role="listbox" aria-busy={loading}>
        {entries.map(entry => <button
          type="button"
          role="option"
          aria-selected={entry.path === selectedPath}
          className={`drg-directory-row${entry.path === selectedPath ? ' drg-directory-row-selected' : ''}`}
          key={entry.path}
          disabled={unavailable}
          title={entry.path}
          onClick={() => { setSelectedPath(entry.path) }}
          onDoubleClick={() => { void navigate(entry.path) }}
        >
          <FolderIcon selected={entry.path === selectedPath} />
          <span>{entry.name}</span>
          <b aria-hidden="true">›</b>
        </button>)}
        {!loading && listing !== undefined && entries.length === 0 && <p className="drg-directory-empty">{props.t('directoryEmpty')}</p>}
        {loading && <div className="drg-directory-loading">{props.t('directoryLoading')}</div>}
      </div>

      {listing?.truncated && <p className="drg-directory-hint">{props.t('directoryTruncated')}</p>}
      {error !== undefined && <p className="drg-directory-error" role="alert">{error}</p>}

      {creating && listing !== undefined && <form className="drg-directory-create" onSubmit={event => { void submitFolder(event) }}>
        <label htmlFor="drg-directory-folder-name">{props.t('directoryFolderName')}</label>
        <div>
          <input
            id="drg-directory-folder-name"
            autoFocus
            value={folderName}
            disabled={createBusy}
            onChange={event => { setFolderName(event.target.value) }}
          />
          <button type="button" disabled={createBusy} onClick={() => { setCreating(false); setCreateError(undefined) }}>{props.t('directoryCancel')}</button>
          <button type="submit" disabled={createBusy || folderName.trim() === ''}>{props.t('directoryCreate')}</button>
        </div>
        {createError !== undefined && <p className="drg-directory-error" role="alert">{createError}</p>}
      </form>}

      <footer className="drg-directory-footer">
        <label className="drg-directory-hidden">
          <input type="checkbox" checked={showHidden} disabled={unavailable} onChange={event => { setShowHidden(event.target.checked) }} />
          <span>{props.t('directoryShowHidden')}</span>
        </label>
        <div>
          <button
            type="button"
            className="drg-secondary"
            disabled={unavailable || listing === undefined}
            onClick={() => { setCreating(true); setCreateError(undefined) }}
          >{props.t('directoryNewFolder')}</button>
          <button type="button" className="drg-secondary" disabled={props.busy || createBusy} onClick={props.onCancel}>{props.t('directoryCancel')}</button>
          <button
            type="button"
            className="drg-primary"
            disabled={unavailable || listing === undefined}
            title={selected?.path ?? listing?.path}
            onClick={() => {
              const path = selected?.path ?? listing?.path
              if (path !== undefined) props.onPicked(path)
            }}
          >{props.t('directorySelect')}</button>
        </div>
      </footer>
    </section>
  </div>
}

function FolderIcon({ selected }: { selected: boolean }): ReactElement {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M2.5 5.5c0-.83.67-1.5 1.5-1.5h3l1.5 1.75H16c.83 0 1.5.67 1.5 1.5v7.25c0 .83-.67 1.5-1.5 1.5H4c-.83 0-1.5-.67-1.5-1.5v-9Z" fill={selected ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
}

async function readApiValue(response: Response): Promise<unknown> {
  if (response.status === 401) {
    location.replace(`${ROUTE_PREFIX}/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`)
    throw new DirectoryApiError('Authentication required.')
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new DirectoryApiError(`Folder request failed with HTTP ${String(response.status)}.`)
  }
  if (!response.ok || !isRecord(body) || body.ok !== true) {
    const message = isRecord(body) && typeof body.message === 'string'
      ? body.message
      : `Folder request failed with HTTP ${String(response.status)}.`
    throw new DirectoryApiError(message)
  }
  return body.value
}

export function normalizeDirectoryListing(value: unknown): RemoteDirectoryListing | undefined {
  if (!isRecord(value)
    || typeof value.path !== 'string'
    || typeof value.home !== 'string'
    || typeof value.truncated !== 'boolean'
    || !Array.isArray(value.crumbs)
    || !Array.isArray(value.entries)) return undefined
  const crumbs = normalizeEntries(value.crumbs)
  const entries = normalizeEntries(value.entries)
  if (crumbs === undefined || entries === undefined) return undefined
  return { path: value.path, home: value.home, truncated: value.truncated, crumbs, entries }
}

function normalizeEntries(values: unknown[]): RemoteDirectoryEntry[] | undefined {
  const entries: RemoteDirectoryEntry[] = []
  for (const value of values) {
    if (!isRecord(value)
      || typeof value.name !== 'string'
      || typeof value.path !== 'string'
      || typeof value.hidden !== 'boolean') return undefined
    entries.push({ name: value.name, path: value.path, hidden: value.hidden })
  }
  return entries
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const DIRECTORY_PICKER_STYLE = `
.drg-directory-mask{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,#000 42%,transparent);font-family:var(--dsw-font-family)}
.drg-directory-dialog{box-sizing:border-box;width:min(680px,100%);height:min(590px,calc(100vh - 48px));display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-shadow-lv4)}
.drg-directory-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px 20px 12px}.drg-directory-header h2{margin:0;font-size:18px;line-height:26px;font-weight:600}.drg-directory-header p{max-width:560px;margin:2px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.drg-directory-close{flex:none;width:30px;height:30px;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:24px;line-height:26px;cursor:pointer}.drg-directory-close:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.drg-directory-crumbs{display:flex;align-items:center;gap:3px;min-height:28px;padding:0 20px 10px;overflow-x:auto;white-space:nowrap}.drg-directory-crumbs span{display:flex;align-items:center;gap:3px}.drg-directory-crumbs b{color:var(--dsw-alias-label-dimmed);font-weight:400}.drg-directory-crumbs button{border:0;border-radius:5px;padding:3px 5px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}.drg-directory-crumbs button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.drg-directory-path{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:8px;padding:0 20px 12px}.drg-directory-path label,.drg-directory-create label{color:var(--dsw-alias-label-secondary);font-size:12px}.drg-directory-path>div,.drg-directory-create>div{display:flex;gap:7px}.drg-directory-path input,.drg-directory-create input{box-sizing:border-box;min-width:0;flex:1;height:32px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:0 9px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:12px/18px var(--dsw-font-mono,ui-monospace,monospace);outline:none}.drg-directory-path input:focus,.drg-directory-create input:focus{border-color:var(--dsw-alias-brand-primary)}.drg-directory-path button,.drg-directory-create button{height:32px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:0 12px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}.drg-directory-path button:hover:not(:disabled),.drg-directory-create button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.drg-directory-level{position:relative;flex:1;min-height:140px;overflow:auto;border-top:1px solid var(--dsw-alias-border-l2);border-bottom:1px solid var(--dsw-alias-border-l2);padding:6px 8px}.drg-directory-row{box-sizing:border-box;width:100%;height:38px;display:grid;grid-template-columns:24px 1fr auto;align-items:center;gap:7px;border:0;border-radius:8px;padding:0 10px;background:transparent;color:var(--dsw-alias-label-primary);text-align:left;font:inherit;font-size:13px;cursor:pointer}.drg-directory-row svg{color:var(--dsw-alias-label-tertiary)}.drg-directory-row>b{color:var(--dsw-alias-label-dimmed);font-weight:400}.drg-directory-row:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}.drg-directory-row-selected{background:var(--dsw-alias-interactive-bg-selected)}.drg-directory-row-selected svg{color:var(--dsw-alias-brand-primary)}
.drg-directory-loading{position:absolute;left:50%;top:12px;transform:translateX(-50%);border-radius:14px;padding:5px 11px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-size:12px;box-shadow:var(--dsw-shadow-lv1)}.drg-directory-empty{margin:32px 0;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:13px}.drg-directory-hint,.drg-directory-error{margin:0;padding:7px 20px;font-size:12px;line-height:18px}.drg-directory-hint{color:var(--dsw-alias-state-warn-label)}.drg-directory-error{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-interactive-bg-hover-danger)}
.drg-directory-create{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:8px;padding:10px 20px;border-bottom:1px solid var(--dsw-alias-border-l2)}.drg-directory-create .drg-directory-error{grid-column:1/-1;padding:6px 8px;border-radius:6px}
.drg-directory-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px}.drg-directory-footer>div{display:flex;gap:8px}.drg-directory-hidden{display:flex;align-items:center;gap:7px;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}.drg-directory-hidden input{accent-color:var(--dsw-alias-brand-primary)}
.drg-directory-dialog button:disabled,.drg-directory-dialog input:disabled{opacity:.45;cursor:default}
@media(max-width:600px){.drg-directory-mask{padding:0}.drg-directory-dialog{width:100%;height:100%;border:0;border-radius:0}.drg-directory-path,.drg-directory-create{grid-template-columns:1fr}.drg-directory-footer{align-items:flex-start;flex-direction:column}.drg-directory-footer>div{width:100%;justify-content:flex-end}.drg-directory-footer .drg-primary,.drg-directory-footer .drg-secondary{padding:0 10px}}
`
