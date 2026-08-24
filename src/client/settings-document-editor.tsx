import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactElement } from 'react'
import { createPortal } from 'react-dom'
import type { RemoteSettingsDocumentView } from '../types.ts'
import { ROUTE_PREFIX } from '../types.ts'
import type { GatewaySessionSource } from './directory-picker.tsx'

export type SettingsDocumentLocaleKey =
  | 'settingsDocumentTitle'
  | 'settingsDocumentFormat'
  | 'settingsDocumentWarning'
  | 'settingsDocumentLoading'
  | 'settingsDocumentLoadFailed'
  | 'settingsDocumentSave'
  | 'settingsDocumentSaving'
  | 'settingsDocumentSaved'
  | 'settingsDocumentSaveFailed'
  | 'settingsDocumentReload'
  | 'settingsDocumentClose'
  | 'settingsDocumentDiscard'

interface RemoteGatewayBridge {
  openSettingsDocument?: () => void
  settingsDocumentOpenPending?: boolean
}

interface RemoteGatewayGlobal {
  __DSH_REMOTE_GATEWAY_BRIDGE__?: RemoteGatewayBridge
}

export interface RemoteSettingsDocumentApi {
  read(signal?: AbortSignal): Promise<RemoteSettingsDocumentView>
  write(content: string, expectedRevision: string): Promise<RemoteSettingsDocumentView>
}

/** 调用只允许已认证远程会话使用的配置文件接口。 */
export class GatewayRemoteSettingsDocumentApi implements RemoteSettingsDocumentApi {
  constructor(private readonly session: GatewaySessionSource) {}

  async read(signal?: AbortSignal): Promise<RemoteSettingsDocumentView> {
    const csrfToken = await this.remoteCsrfToken()
    const response = await fetch(`${ROUTE_PREFIX}/api/settings-document`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'x-dsh-remote-gateway-csrf': csrfToken },
      ...(signal === undefined ? {} : { signal }),
    })
    return normalizeDocument(await readApiValue(response))
  }

  async write(content: string, expectedRevision: string): Promise<RemoteSettingsDocumentView> {
    const csrfToken = await this.remoteCsrfToken()
    const response = await fetch(`${ROUTE_PREFIX}/api/settings-document`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        'x-dsh-remote-gateway-csrf': csrfToken,
      },
      body: JSON.stringify({ content, expectedRevision }),
    })
    return normalizeDocument(await readApiValue(response))
  }

  private async remoteCsrfToken(): Promise<string> {
    let snapshot = this.session.getSnapshot()
    if (snapshot.mode !== 'gateway-authenticated' || snapshot.csrfToken === undefined) {
      await this.session.refresh()
      snapshot = this.session.getSnapshot()
    }
    if (snapshot.mode !== 'gateway-authenticated' || snapshot.csrfToken === undefined) {
      throw new SettingsDocumentApiError('Remote gateway authentication is unavailable.')
    }
    return snapshot.csrfToken
  }
}

export class SettingsDocumentApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SettingsDocumentApiError'
  }
}

/**
 * 无可见占位的 settings.action 贡献。远程启动垫片接管原生 openDocument 后，
 * 通过页面 bridge 打开此编辑器；本机页面不安装垫片，仍调用 DSH 原生编辑器。
 */
export function GatewaySettingsDocumentHost(props: {
  api: RemoteSettingsDocumentApi
  t(key: SettingsDocumentLocaleKey): string
}): ReactElement | null {
  const [open, setOpen] = useState(false)
  const [source, setSource] = useState<RemoteSettingsDocumentView>()
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string>()
  const loadGeneration = useRef(0)
  const loadController = useRef<AbortController>()

  const load = useCallback(async (): Promise<void> => {
    loadController.current?.abort()
    const controller = new AbortController()
    loadController.current = controller
    const generation = ++loadGeneration.current
    setLoading(true)
    setSaved(false)
    setError(undefined)
    try {
      const next = await props.api.read(controller.signal)
      if (generation !== loadGeneration.current) return
      setSource(next)
      setDraft(next.content)
    } catch (failure: unknown) {
      if (generation !== loadGeneration.current || isAbort(failure)) return
      setError(failure instanceof SettingsDocumentApiError ? failure.message : props.t('settingsDocumentLoadFailed'))
    } finally {
      if (generation === loadGeneration.current) setLoading(false)
    }
  }, [props.api, props.t])

  useEffect(() => {
    const global = globalThis as typeof globalThis & RemoteGatewayGlobal
    const bridge = global.__DSH_REMOTE_GATEWAY_BRIDGE__ ??= {}
    const openEditor = (): void => { setOpen(true) }
    const previous = bridge.openSettingsDocument
    bridge.openSettingsDocument = openEditor
    if (bridge.settingsDocumentOpenPending === true) {
      delete bridge.settingsDocumentOpenPending
      openEditor()
    }
    return () => {
      if (bridge.openSettingsDocument !== openEditor) return
      if (previous === undefined) delete bridge.openSettingsDocument
      else bridge.openSettingsDocument = previous
    }
  }, [])

  useEffect(() => {
    if (open) void load()
    else {
      loadController.current?.abort()
      loadGeneration.current += 1
      setSource(undefined)
      setDraft('')
      setError(undefined)
      setSaved(false)
    }
  }, [load, open])

  const dirty = source !== undefined && draft !== source.content
  const close = (): void => {
    if (dirty && !window.confirm(props.t('settingsDocumentDiscard'))) return
    setOpen(false)
  }
  const save = async (): Promise<void> => {
    if (source === undefined || saving || !dirty) return
    setSaving(true)
    setSaved(false)
    setError(undefined)
    try {
      const next = await props.api.write(draft, source.revision)
      setSource(next)
      setDraft(next.content)
      setSaved(true)
    } catch (failure: unknown) {
      setError(failure instanceof SettingsDocumentApiError ? failure.message : props.t('settingsDocumentSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  if (!open) return null
  return createPortal(<div
    className="drg-document-mask"
    role="presentation"
    onMouseDown={(event: MouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) close()
    }}
  >
    <section
      className="drg-document-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={props.t('settingsDocumentTitle')}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      <header className="drg-document-header">
        <div>
          <div className="drg-document-title-row">
            <h2>{props.t('settingsDocumentTitle')}</h2>
            {source === undefined ? null : <span>{props.t('settingsDocumentFormat')}: {source.format.toUpperCase()}</span>}
          </div>
          <p>{props.t('settingsDocumentWarning')}</p>
        </div>
        <button type="button" aria-label={props.t('settingsDocumentClose')} onClick={close}>×</button>
      </header>

      <div className="drg-document-editor">
        {loading && source === undefined
          ? <p className="drg-document-loading">{props.t('settingsDocumentLoading')}</p>
          : <textarea
              autoFocus
              aria-label={props.t('settingsDocumentTitle')}
              value={draft}
              disabled={source === undefined || saving}
              spellCheck={false}
              onChange={event => { setDraft(event.target.value); setSaved(false) }}
            />}
      </div>

      {error === undefined ? null : <p className="drg-document-error" role="alert">{error}</p>}
      {saved ? <p className="drg-document-saved" role="status">{props.t('settingsDocumentSaved')}</p> : null}

      <footer className="drg-document-footer">
        <button type="button" className="drg-secondary" disabled={loading || saving} onClick={() => {
          if (!dirty || window.confirm(props.t('settingsDocumentDiscard'))) void load()
        }}>{props.t('settingsDocumentReload')}</button>
        <div>
          <button type="button" className="drg-secondary" disabled={saving} onClick={close}>{props.t('settingsDocumentClose')}</button>
          <button type="button" className="drg-primary" disabled={!dirty || loading || saving} onClick={() => { void save() }}>
            {saving ? props.t('settingsDocumentSaving') : props.t('settingsDocumentSave')}
          </button>
        </div>
      </footer>
    </section>
  </div>, document.body)
}

function normalizeDocument(value: unknown): RemoteSettingsDocumentView {
  if (!isRecord(value)
    || typeof value.content !== 'string'
    || (value.format !== 'yaml' && value.format !== 'json')
    || typeof value.revision !== 'string'
    || !/^[a-f\d]{64}$/.test(value.revision)) {
    throw new SettingsDocumentApiError('The gateway returned an invalid settings document.')
  }
  return { content: value.content, format: value.format, revision: value.revision }
}

async function readApiValue(response: Response): Promise<unknown> {
  if (response.status === 401) {
    location.replace(`${ROUTE_PREFIX}/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`)
    throw new SettingsDocumentApiError('Authentication required.')
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new SettingsDocumentApiError(`Settings document request failed with HTTP ${String(response.status)}.`)
  }
  if (!response.ok || !isRecord(body) || body.ok !== true) {
    const message = isRecord(body) && typeof body.message === 'string'
      ? body.message
      : `Settings document request failed with HTTP ${String(response.status)}.`
    throw new SettingsDocumentApiError(message)
  }
  return body.value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export const SETTINGS_DOCUMENT_EDITOR_STYLE = `
.drg-document-mask{position:fixed;inset:0;z-index:1100;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,#000 42%,transparent);font-family:var(--dsw-font-family)}
.drg-document-dialog{box-sizing:border-box;width:min(920px,100%);height:min(720px,calc(100vh - 48px));display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-shadow-lv4)}
.drg-document-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px 20px 14px;border-bottom:1px solid var(--dsw-alias-border-l2)}.drg-document-header h2{margin:0;font-size:18px;line-height:26px;font-weight:600}.drg-document-header p{margin:4px 0 0;color:var(--dsw-alias-state-warn-label);font-size:12px;line-height:18px}.drg-document-title-row{display:flex;align-items:center;gap:10px}.drg-document-title-row span{border-radius:10px;padding:2px 7px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary);font:10px/16px var(--dsw-font-mono,ui-monospace,monospace)}
.drg-document-header>button{flex:none;width:30px;height:30px;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:24px;line-height:26px;cursor:pointer}.drg-document-header>button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.drg-document-editor{position:relative;flex:1;min-height:180px;padding:12px 16px;background:var(--dsw-alias-bg-layer-2)}.drg-document-editor textarea{box-sizing:border-box;width:100%;height:100%;resize:none;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:12px 14px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:12px/19px var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);tab-size:2;outline:none}.drg-document-editor textarea:focus{border-color:var(--dsw-alias-brand-primary)}.drg-document-loading{margin:40px 0;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:13px}
.drg-document-error,.drg-document-saved{margin:0;padding:8px 20px;font-size:12px;line-height:18px}.drg-document-error{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-interactive-bg-hover-danger)}.drg-document-saved{color:var(--dsw-alias-state-success-primary)}
.drg-document-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;border-top:1px solid var(--dsw-alias-border-l2)}.drg-document-footer>div{display:flex;gap:8px}.drg-document-dialog button:disabled,.drg-document-dialog textarea:disabled{opacity:.45;cursor:default}
@media(max-width:600px){.drg-document-mask{padding:0}.drg-document-dialog{width:100%;height:100%;border:0;border-radius:0}.drg-document-footer{padding:10px 12px}.drg-document-header{padding:14px 14px 12px}.drg-document-editor{padding:8px}}
`
