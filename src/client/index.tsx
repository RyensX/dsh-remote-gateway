/** Browser settings page for dsh-remote-gateway. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import type { GatewayClientContext } from '../dsh-client.ts'
import type {
  GatewayAccessAddress, GatewayConfigUpdate, GatewayConfigView, PublicGatewayConfig,
} from '../types.ts'
import { ROUTE_PREFIX } from '../types.ts'
import {
  DIRECTORY_PICKER_STYLE, GatewayDirectoryFlow, GatewayRemoteDirectoryApi,
} from './directory-picker.tsx'
import {
  GatewayRemoteSettingsDocumentApi, GatewaySettingsDocumentHost,
  SETTINGS_DOCUMENT_EDITOR_STYLE,
} from './settings-document-editor.tsx'
import { normalizeGatewayView } from './view.ts'

const LOCALE_NS = 'settings.dshRemoteGateway'

const zh = {
  nav: '网关配置',
  title: '远程网关',
  intro: 'DSH本身只能本地访问，由网关提供安全的远程转发',
  unsavedHint: '配置已更改，请点击“保存”后生效。',
  loading: '正在读取网关配置…',
  loadFailed: '无法读取网关配置。',
  disabled: '已关闭',
  running: '运行中',
  passwordRequired: '等待设置密码',
  restartRequired: '需要重启 DSH',
  failed: '启动失败',
  starting: '正在启动',
  stopping: '正在停止',
  addresses: '访问地址与二维码',
  noAddresses: '当前没有可用的网关地址。请先修复监听配置。',
  gatewayDisabled: '远程网关当前已关闭，本机仍可通过 127.0.0.1 正常使用 DSH。',
  enabled: '启用远程网关',
  enabledHint: '关闭后立即停止局域网监听并清除所有远程认证；重新开启不需要重启 DSH。',
  copy: '复制地址',
  copied: '已复制',
  localAddress: '本机',
  lanAddress: '局域网',
  qrCode: '二维码',
  listener: '监听配置',
  address: '监听地址',
  port: '端口',
  allowlist: 'IP 白名单',
  allowlistHint: '每行一个 IPv4、IPv6 或 CIDR；留空表示不限制。名单内仍需密码。',
  allowedHosts: '额外允许的 Host',
  allowedHostsHint: '每行一个精确 DNS 名称或 NAT 后的访问 IP；本机网卡 IP 和 localhost 无需填写。',
  ttl: '认证过期时间（分钟）',
  password: '修改密码',
  currentPassword: '当前密码',
  newPassword: '新密码',
  confirmation: '确认新密码',
  passwordHint: '不修改时保持为空；新密码至少 15 个字符。',
  https: '启用 HTTPS',
  certPath: '证书 PEM 绝对路径',
  keyPath: '私钥 PEM 绝对路径',
  httpWarning: '当前网关使用 HTTP，密码、会话和 DSH 内容未加密。',
  restartHint: '监听地址、端口或 HTTPS 已保存，但需要重启 DSH 后生效。二维码只对应当前实际地址。',
  save: '保存',
  saving: '保存中…',
  reload: '重新加载',
  saveFailed: '保存失败',
  invalidPort: '端口必须是 1 到 65535 之间的整数。',
  invalidTtl: '认证过期时间必须是 1 到 10080 分钟。',
  passwordMismatch: '两次输入的新密码不一致。',
  passwordTooShort: '新密码至少需要 15 个字符。',
  failureAddressInUse: '网关监听地址或端口已被占用。',
  failureAddressUnavailable: '当前设备无法使用配置的监听地址。',
  failureTlsInvalid: 'HTTPS 证书或私钥无效。',
  failureListenFailed: '远程网关启动失败。',
  logout: '退出认证',
  directoryTitle: '选择工程文件夹',
  directoryHome: '主目录',
  directoryPath: '路径',
  directoryGo: '前往',
  directoryNewFolder: '新建文件夹',
  directoryFolderName: '文件夹名称',
  directoryCreate: '创建',
  directoryCancel: '取消',
  directorySelect: '选择此文件夹',
  directoryLoading: '正在读取文件夹…',
  directoryEmpty: '这里没有可显示的文件夹',
  directoryShowHidden: '显示隐藏文件夹',
  directoryTruncated: '文件夹过多，仅显示排序后的前 1000 项。',
  directoryLoadFailed: '无法读取这个文件夹。',
  directoryCreateFailed: '无法新建文件夹。',
  settingsDocumentTitle: '编辑配置文件',
  settingsDocumentFormat: '格式',
  settingsDocumentWarning: '文件可能包含密钥等敏感信息，请仅在可信网络和 HTTPS 下编辑；保存前会校验格式，并拒绝覆盖其他位置的新修改。',
  settingsDocumentLoading: '正在读取配置文件…',
  settingsDocumentLoadFailed: '无法读取配置文件。',
  settingsDocumentSave: '保存',
  settingsDocumentSaving: '保存中…',
  settingsDocumentSaved: '配置文件已保存。',
  settingsDocumentSaveFailed: '无法保存配置文件。',
  settingsDocumentReload: '重新加载',
  settingsDocumentClose: '关闭',
  settingsDocumentDiscard: '当前修改尚未保存，确定要放弃吗？',
}

const en: typeof zh = {
  nav: 'Gateway',
  title: 'Remote gateway',
  intro: 'The native DSH server stays on 127.0.0.1; this gateway authenticates LAN access before proxying it.',
  unsavedHint: 'Settings have changed. Click Save to apply them.',
  loading: 'Loading gateway settings…',
  loadFailed: 'Could not load gateway settings.',
  disabled: 'Disabled',
  running: 'Running',
  passwordRequired: 'Password required',
  restartRequired: 'Restart DSH',
  failed: 'Startup failed',
  starting: 'Starting',
  stopping: 'Stopping',
  addresses: 'Access addresses and QR codes',
  noAddresses: 'No gateway address is currently available. Repair the listener settings first.',
  gatewayDisabled: 'The remote gateway is disabled. DSH remains available locally on 127.0.0.1.',
  enabled: 'Enable remote gateway',
  enabledHint: 'Disabling immediately stops LAN listening and clears remote authentication. Re-enabling needs no DSH restart.',
  copy: 'Copy address',
  copied: 'Copied',
  localAddress: 'Local',
  lanAddress: 'LAN',
  qrCode: 'QR code',
  listener: 'Listener',
  address: 'Listen address',
  port: 'Port',
  allowlist: 'IP allowlist',
  allowlistHint: 'One IPv4, IPv6, or CIDR per line. Empty means unrestricted; listed clients still need the password.',
  allowedHosts: 'Additional allowed Hosts',
  allowedHostsHint: 'One exact DNS name or NAT-facing IP per line. Local interface IPs and localhost are accepted automatically.',
  ttl: 'Authentication expiry (minutes)',
  password: 'Change password',
  currentPassword: 'Current password',
  newPassword: 'New password',
  confirmation: 'Confirm new password',
  passwordHint: 'Leave blank to keep the current password; new passwords need at least 15 characters.',
  https: 'Enable HTTPS',
  certPath: 'Certificate PEM absolute path',
  keyPath: 'Private-key PEM absolute path',
  httpWarning: 'This gateway uses HTTP. Passwords, sessions, and DSH content are not encrypted.',
  restartHint: 'Listener or HTTPS changes are saved but require a DSH restart. QR codes only represent active addresses.',
  save: 'Save',
  saving: 'Saving…',
  reload: 'Reload',
  saveFailed: 'Save failed',
  invalidPort: 'Port must be an integer from 1 through 65535.',
  invalidTtl: 'Authentication expiry must be from 1 through 10080 minutes.',
  passwordMismatch: 'The new passwords do not match.',
  passwordTooShort: 'The new password needs at least 15 characters.',
  failureAddressInUse: 'The gateway listen address or port is already in use.',
  failureAddressUnavailable: 'The configured listen address is unavailable on this device.',
  failureTlsInvalid: 'The HTTPS certificate or private key is invalid.',
  failureListenFailed: 'The remote gateway failed to start.',
  logout: 'Sign out',
  directoryTitle: 'Select project folder',
  directoryHome: 'Home',
  directoryPath: 'Path',
  directoryGo: 'Go',
  directoryNewFolder: 'New folder',
  directoryFolderName: 'Folder name',
  directoryCreate: 'Create',
  directoryCancel: 'Cancel',
  directorySelect: 'Select this folder',
  directoryLoading: 'Loading folders…',
  directoryEmpty: 'No folders to show here',
  directoryShowHidden: 'Show hidden folders',
  directoryTruncated: 'Too many folders; only the first 1,000 in sort order are shown.',
  directoryLoadFailed: 'Could not open this folder.',
  directoryCreateFailed: 'Could not create the folder.',
  settingsDocumentTitle: 'Edit configuration file',
  settingsDocumentFormat: 'Format',
  settingsDocumentWarning: 'This file may contain secrets; edit it only on a trusted network over HTTPS. Syntax is validated before saving, and newer external changes are never overwritten.',
  settingsDocumentLoading: 'Loading configuration file…',
  settingsDocumentLoadFailed: 'Could not load the configuration file.',
  settingsDocumentSave: 'Save',
  settingsDocumentSaving: 'Saving…',
  settingsDocumentSaved: 'Configuration file saved.',
  settingsDocumentSaveFailed: 'Could not save the configuration file.',
  settingsDocumentReload: 'Reload',
  settingsDocumentClose: 'Close',
  settingsDocumentDiscard: 'Discard the unsaved changes?',
}

type LocaleKey = keyof typeof zh

interface Draft {
  enabled: boolean
  listenAddress: string
  port: string
  ipAllowlist: string
  allowedHosts: string
  authTtlMinutes: string
  tlsEnabled: boolean
  certPath: string
  keyPath: string
  currentPassword: string
  newPassword: string
  confirmation: string
}

interface Props {
  t: (key: LocaleKey) => string
  close: () => void
}

/** Full gateway settings page contributed to the DSH settings shell. */
export function GatewaySettingsSection({ t }: Props) {
  const [view, setView] = useState<GatewayConfigView>()
  const [csrfToken, setCsrfToken] = useState<string>()
  const [draft, setDraft] = useState<Draft>()
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)

  const load = async (): Promise<void> => {
    setError(undefined)
    try {
      const next = await fetchView()
      setView(next.value)
      setCsrfToken(next.csrfToken)
      setDraft(toDraft(next.value.desired))
    } catch (failure) {
      setError(failure instanceof GatewayApiError ? failure.message : t('loadFailed'))
    }
  }
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (view?.status !== 'starting' && view?.status !== 'stopping') return
    const timer = window.setInterval(() => { void load() }, 500)
    return () => { window.clearInterval(timer) }
  }, [view?.status])

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (view === undefined || draft === undefined || csrfToken === undefined) return
    const port = Number(draft.port)
    const ttl = Number(draft.authTtlMinutes)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError(t('invalidPort'))
      return
    }
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 10080) {
      setError(t('invalidTtl'))
      return
    }
    if (draft.newPassword !== draft.confirmation) {
      setError(t('passwordMismatch'))
      return
    }
    if (draft.newPassword !== '' && [...draft.newPassword].length < 15) {
      setError(t('passwordTooShort'))
      return
    }
    const update: GatewayConfigUpdate = {
      expectedRevision: view.revision,
      enabled: draft.enabled,
      listenAddress: draft.listenAddress.trim(),
      port,
      ipAllowlist: draft.ipAllowlist.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      allowedHosts: draft.allowedHosts.split(/\r?\n/).map(line => line.trim().toLowerCase()).filter(Boolean),
      authTtlMinutes: ttl,
      tls: {
        enabled: draft.tlsEnabled,
        ...(draft.certPath.trim() === '' ? {} : { certPath: draft.certPath.trim() }),
        ...(draft.keyPath.trim() === '' ? {} : { keyPath: draft.keyPath.trim() }),
      },
      ...(draft.newPassword === ''
        ? {}
        : {
            passwordChange: {
              ...(view.mode === 'gateway-authenticated' ? { currentPassword: draft.currentPassword } : {}),
              newPassword: draft.newPassword,
              confirmation: draft.confirmation,
            },
          }),
    }
    setSaving(true)
    setError(undefined)
    try {
      const next = await saveView(update, csrfToken)
      setView(next.value)
      setCsrfToken(next.csrfToken)
      setDraft(toDraft(next.value.desired))
    } catch (failure) {
      setError(failure instanceof GatewayApiError ? failure.message : t('saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  if (view === undefined || draft === undefined) {
    return <div className="drg-page"><h2>{t('title')}</h2><p>{error ?? t('loading')}</p></div>
  }
  const statusKey = statusLocaleKey(view.status)
  const failureKey = view.failure === undefined ? undefined : failureLocaleKey(view.failure.code)
  const hasUnsavedChanges = draftHasChanges(draft, view.desired)
  return (
    <div className="drg-page">
      <header className="drg-header">
        <div className="drg-title-row">
          <h2>{t('title')}</h2>
          <span className={`drg-status drg-status-${view.status}`}>{t(statusKey)}</span>
        </div>
        <p>{t('intro')}</p>
        {hasUnsavedChanges ? <p className="drg-unsaved-hint" role="status">{t('unsavedHint')}</p> : null}
      </header>
      <form onSubmit={event => { void save(event) }}>
        <div className="drg-setting-list">
          <SettingRow title={t('enabled')} description={t('enabledHint')}>
            <Switch
              checked={draft.enabled}
              label={t('enabled')}
              onChange={enabled => setDraft(previous => previous === undefined ? previous : { ...previous, enabled })}
            />
          </SettingRow>
        </div>
        {view.desired.enabled && view.active?.protocol === 'http' ? <p className="drg-warning">{t('httpWarning')}</p> : null}
        {view.failure === undefined ? null : <p className="drg-error" role="alert">{
          failureKey === undefined ? view.failure.message : t(failureKey)
        }</p>}
        {view.restartRequiredFields.length === 0 ? null : <p className="drg-notice">{t('restartHint')}</p>}
        <section className="drg-section">
          <h3>{t('addresses')}</h3>
          {!view.desired.enabled
            ? <p className="drg-muted">{t('gatewayDisabled')}</p>
            : view.accessAddresses.length === 0
              ? <p className="drg-muted">{t('noAddresses')}</p>
              : <div className="drg-address-grid">{view.accessAddresses.map(address => <AddressCard key={address.id} address={address} t={t} />)}</div>}
        </section>
        <section className="drg-section">
          <h3>{t('listener')}</h3>
          <div className="drg-columns">
            <Field label={t('address')}><input value={draft.listenAddress} onChange={bind(setDraft, 'listenAddress')} required /></Field>
            <Field label={t('port')}><input type="number" min={1} max={65535} value={draft.port} onChange={bind(setDraft, 'port')} required /></Field>
          </div>
          <Field label={t('allowlist')} hint={t('allowlistHint')}><textarea rows={5} value={draft.ipAllowlist} onChange={bind(setDraft, 'ipAllowlist')} /></Field>
          <Field label={t('allowedHosts')} hint={t('allowedHostsHint')}><textarea rows={3} value={draft.allowedHosts} onChange={bind(setDraft, 'allowedHosts')} /></Field>
          <Field label={t('ttl')}><input type="number" min={1} max={10080} value={draft.authTtlMinutes} onChange={bind(setDraft, 'authTtlMinutes')} required /></Field>
        </section>
        <section className="drg-section">
          <h3>{t('password')}</h3>
          <p className="drg-muted">{t('passwordHint')}</p>
          {view.mode === 'gateway-authenticated' && draft.newPassword !== ''
            ? <Field label={t('currentPassword')}><input type="password" autoComplete="current-password" value={draft.currentPassword} onChange={bind(setDraft, 'currentPassword')} /></Field>
            : null}
          <div className="drg-columns">
            <Field label={t('newPassword')}><input type="password" autoComplete="new-password" value={draft.newPassword} onChange={bind(setDraft, 'newPassword')} /></Field>
            <Field label={t('confirmation')}><input type="password" autoComplete="new-password" value={draft.confirmation} onChange={bind(setDraft, 'confirmation')} /></Field>
          </div>
        </section>
        <section className="drg-section">
          <SettingRow title={t('https')}>
            <Switch
              checked={draft.tlsEnabled}
              label={t('https')}
              onChange={tlsEnabled => setDraft(previous => previous === undefined ? previous : { ...previous, tlsEnabled })}
            />
          </SettingRow>
          {draft.tlsEnabled ? <div className="drg-columns">
            <Field label={t('certPath')}><input value={draft.certPath} onChange={bind(setDraft, 'certPath')} required /></Field>
            <Field label={t('keyPath')}><input value={draft.keyPath} onChange={bind(setDraft, 'keyPath')} required /></Field>
          </div> : null}
        </section>
        {error === undefined ? null : <p className="drg-error" role="alert">{error}</p>}
        <div className="drg-actions">
          <button type="button" className="drg-secondary" onClick={() => { void load() }}>{t('reload')}</button>
          <button type="submit" className="drg-primary" disabled={saving}>{saving ? t('saving') : t('save')}</button>
        </div>
      </form>
    </div>
  )
}

function Field(props: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="drg-field"><span>{props.label}</span>{props.children}{props.hint === undefined ? null : <small>{props.hint}</small>}</label>
}

function SettingRow(props: { title: string; description?: string; children: React.ReactNode }) {
  return <div className="drg-setting-row">
    <div className="drg-setting-copy">
      <div className="drg-setting-title">{props.title}</div>
      {props.description === undefined ? null : <div className="drg-setting-description">{props.description}</div>}
    </div>
    {props.children}
  </div>
}

function Switch(props: { checked: boolean; label: string; onChange: (checked: boolean) => void }) {
  return <button
    type="button"
    role="switch"
    aria-checked={props.checked}
    aria-label={props.label}
    className={`drg-switch${props.checked ? ' drg-switch-on' : ''}`}
    onClick={() => { props.onChange(!props.checked) }}
  ><span /></button>
}

function AddressCard({ address, t }: { address: GatewayAccessAddress; t: (key: LocaleKey) => string }) {
  const [copied, setCopied] = useState(false)
  const addressLabel = address.local
    ? t('localAddress')
    : `${t('lanAddress')}${address.interfaceName === undefined ? '' : ` · ${address.interfaceName}`}`
  return <article className="drg-address-card">
    <div className="drg-address-head"><strong>{addressLabel}</strong><span>{address.family.toUpperCase()}</span></div>
    <code>{address.url}</code>
    <img src={address.qrDataUrl} alt={`${addressLabel} ${t('qrCode')}`} width={112} height={112} />
    <button type="button" className="drg-secondary" onClick={() => {
      void navigator.clipboard.writeText(address.url).then(() => {
        setCopied(true)
        window.setTimeout(() => { setCopied(false) }, 1500)
      })
    }}>{copied ? t('copied') : t('copy')}</button>
  </article>
}

function bind(setDraft: React.Dispatch<React.SetStateAction<Draft | undefined>>, key: keyof Draft) {
  return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
    setDraft(previous => previous === undefined ? previous : { ...previous, [key]: event.target.value })
  }
}

function toDraft(config: PublicGatewayConfig): Draft {
  return {
    enabled: config.enabled,
    listenAddress: config.listenAddress,
    port: config.port?.toString() ?? '',
    ipAllowlist: config.ipAllowlist.join('\n'),
    allowedHosts: config.allowedHosts.join('\n'),
    authTtlMinutes: String(config.authTtlMinutes),
    tlsEnabled: config.tls.enabled,
    certPath: config.tls.certPath ?? '',
    keyPath: config.tls.keyPath ?? '',
    currentPassword: '',
    newPassword: '',
    confirmation: '',
  }
}

function draftHasChanges(draft: Draft, config: PublicGatewayConfig): boolean {
  const ipAllowlist = draft.ipAllowlist.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const allowedHosts = draft.allowedHosts.split(/\r?\n/).map(line => line.trim().toLowerCase()).filter(Boolean)
  return draft.enabled !== config.enabled
    || draft.listenAddress.trim() !== config.listenAddress
    || draft.port.trim() !== (config.port?.toString() ?? '')
    || ipAllowlist.join('\0') !== config.ipAllowlist.join('\0')
    || allowedHosts.join('\0') !== config.allowedHosts.join('\0')
    || draft.authTtlMinutes.trim() !== String(config.authTtlMinutes)
    || draft.tlsEnabled !== config.tls.enabled
    || draft.certPath.trim() !== (config.tls.certPath ?? '')
    || draft.keyPath.trim() !== (config.tls.keyPath ?? '')
    || draft.newPassword !== ''
}

interface ViewResponse {
  value: GatewayConfigView
  csrfToken: string
}

class GatewayApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GatewayApiError'
  }
}

async function fetchView(): Promise<ViewResponse> {
  const response = await fetch(`${ROUTE_PREFIX}/api/config`, { credentials: 'same-origin', cache: 'no-store' })
  return readViewResponse(response)
}

async function saveView(update: GatewayConfigUpdate, csrfToken: string): Promise<ViewResponse> {
  const response = await fetch(`${ROUTE_PREFIX}/api/config`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      'x-dsh-remote-gateway-csrf': csrfToken,
    },
    body: JSON.stringify(update),
  })
  return readViewResponse(response)
}

async function readViewResponse(response: Response): Promise<ViewResponse> {
  if (response.status === 401) {
    location.replace(`${ROUTE_PREFIX}/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`)
    throw new GatewayApiError('Authentication required.')
  }
  const body = await response.json() as { ok?: unknown; value?: unknown; csrfToken?: unknown; message?: unknown }
  const value = normalizeGatewayView(body.value)
  if (!response.ok || body.ok !== true || value === undefined || typeof body.csrfToken !== 'string') {
    throw new GatewayApiError(typeof body.message === 'string' ? body.message : `HTTP ${String(response.status)}`)
  }
  return { value, csrfToken: body.csrfToken }
}

function statusLocaleKey(status: GatewayConfigView['status']): LocaleKey {
  const map: Record<GatewayConfigView['status'], LocaleKey> = {
    disabled: 'disabled',
    starting: 'starting',
    'password-required': 'passwordRequired',
    running: 'running',
    'restart-required': 'restartRequired',
    failed: 'failed',
    stopping: 'stopping',
  }
  return map[status]
}

function failureLocaleKey(code: string): LocaleKey | undefined {
  const map: Readonly<Record<string, LocaleKey>> = {
    GATEWAY_ADDRESS_IN_USE: 'failureAddressInUse',
    GATEWAY_ADDRESS_UNAVAILABLE: 'failureAddressUnavailable',
    GATEWAY_TLS_INVALID: 'failureTlsInvalid',
    GATEWAY_LISTEN_FAILED: 'failureListenFailed',
  }
  return map[code]
}

interface GatewaySessionSnapshot {
  mode?: GatewayConfigView['mode']
  csrfToken?: string
  loggingOut: boolean
}

/** 共享认证状态，让侧栏退出按钮和过期检查读取同一份结果。 */
class GatewayBrowserSession {
  private snapshot: GatewaySessionSnapshot = { loggingOut: false }
  private readonly listeners = new Set<() => void>()
  private refreshTask: Promise<void> | undefined

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  readonly getSnapshot = (): GatewaySessionSnapshot => this.snapshot

  start(): () => void {
    void this.refresh()
    const timer = window.setInterval(() => { void this.refresh() }, 30_000)
    return () => { window.clearInterval(timer) }
  }

  refresh(): Promise<void> {
    if (this.refreshTask !== undefined) return this.refreshTask
    this.refreshTask = this.load().finally(() => { this.refreshTask = undefined })
    return this.refreshTask
  }

  async logout(): Promise<void> {
    if (this.snapshot.mode !== 'gateway-authenticated' || this.snapshot.loggingOut) return
    if (this.snapshot.csrfToken === undefined) await this.refresh()
    const csrfToken = this.snapshot.csrfToken
    if (csrfToken === undefined) return
    this.update({ ...this.snapshot, loggingOut: true })
    try {
      await fetch(`${ROUTE_PREFIX}/logout`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-dsh-remote-gateway-csrf': csrfToken },
      })
      location.replace(`${ROUTE_PREFIX}/login`)
    } catch {
      this.update({ ...this.snapshot, loggingOut: false })
    }
  }

  private async load(): Promise<void> {
    try {
      const response = await fetch(`${ROUTE_PREFIX}/api/session`, { credentials: 'same-origin', cache: 'no-store' })
      if (response.status === 401) {
        location.replace(`${ROUTE_PREFIX}/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`)
        return
      }
      const body = await response.json() as { ok?: unknown; mode?: unknown; csrfToken?: unknown }
      if (response.ok && body.ok === true
        && (body.mode === 'local-direct' || body.mode === 'gateway-authenticated')
        && typeof body.csrfToken === 'string') {
        this.update({ mode: body.mode, csrfToken: body.csrfToken, loggingOut: false })
      }
    } catch {
      // DSH 自身的连接状态负责展示临时网络故障。
    }
  }

  private update(snapshot: GatewaySessionSnapshot): void {
    this.snapshot = snapshot
    for (const listener of this.listeners) listener()
  }
}

function GatewayLogoutAction(props: {
  gatewaySession: GatewayBrowserSession
  t: (key: LocaleKey) => string
  wide: boolean
}) {
  const snapshot = useSyncExternalStore(
    props.gatewaySession.subscribe,
    props.gatewaySession.getSnapshot,
    props.gatewaySession.getSnapshot,
  )
  if (snapshot.mode !== 'gateway-authenticated') return null
  return <button
    type="button"
    className={`drg-sidebar-logout${props.wide ? '' : ' drg-sidebar-logout-rail'}`}
    disabled={snapshot.loggingOut}
    aria-busy={snapshot.loggingOut}
    aria-label={props.t('logout')}
    title={props.wide ? undefined : props.t('logout')}
    onClick={() => { void props.gatewaySession.logout() }}
  >
    <svg width={props.wide ? 16 : 18} height={props.wide ? 16 : 18} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.5 3H3.75A1.75 1.75 0 0 0 2 4.75v6.5C2 12.217 2.783 13 3.75 13H6.5M9.5 4.5 13 8l-3.5 3.5M13 8H5.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
    {props.wide && <span>{props.t('logout')}</span>}
  </button>
}

/** Required browser services. */
export const inject = ['slots', 'locale', 'workspaces']

/** Register the settings page, dictionaries, styles, and expiry redirect guard. */
export function apply(ctx: GatewayClientContext): void {
  const gatewaySession = new GatewayBrowserSession()
  const directoryApi = new GatewayRemoteDirectoryApi(gatewaySession)
  const settingsDocumentApi = new GatewayRemoteSettingsDocumentApi(gatewaySession)
  ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh, en }), 'dsh-remote-gateway: locale')
  ctx.effect(() => installStyles(), 'dsh-remote-gateway: styles')
  ctx.effect(() => gatewaySession.start(), 'dsh-remote-gateway: browser authentication state')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'dsh-remote-gateway',
    order: 30,
    label: () => ctx.locale.bind(LOCALE_NS)('nav'),
    locale: LOCALE_NS,
  }, GatewaySettingsSection))
  // 本机不注册此接管面：原生 settings.openDocument 继续打开宿主机编辑器。
  if (!isLoopbackBrowserHostname(location.hostname)) {
    ctx.slots.inject('settings.action', () => ctx.slots.register({
      name: 'settings.action',
      id: 'dsh-remote-gateway-settings-document-host',
      order: 100,
      locale: LOCALE_NS,
      inject: () => ({ api: settingsDocumentApi, t: ctx.locale.bind(LOCALE_NS) }),
    }, GatewaySettingsDocumentHost))
  }
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'dsh-remote-gateway-logout',
    order: 100,
    locale: LOCALE_NS,
    inject: () => ({ gatewaySession }),
  }, GatewayLogoutAction))
  const directoryT = ctx.locale.bind(LOCALE_NS)
  const pickLocal = () => ctx.workspaces.pickDirectory()
  const directoryFlowInject = () => ({
    gatewaySession,
    directoryApi,
    pickLocal,
    t: directoryT,
  })
  ctx.slots.inject('conversation.hero.workspace.directoryFlow', () => ctx.slots.register({
    name: 'conversation.hero.workspace.directoryFlow',
    inject: directoryFlowInject,
  }, GatewayDirectoryFlow))
  ctx.slots.inject('sidebar.workspaces.directoryFlow', () => ctx.slots.register({
    name: 'sidebar.workspaces.directoryFlow',
    inject: directoryFlowInject,
  }, GatewayDirectoryFlow))
}

function installStyles(): () => void {
  const style = document.createElement('style')
  style.dataset.dshRemoteGateway = 'true'
  style.textContent = `${STYLE}\n${DIRECTORY_PICKER_STYLE}\n${SETTINGS_DOCUMENT_EDITOR_STYLE}`
  document.head.append(style)
  return () => { style.remove() }
}

function isLoopbackBrowserHostname(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]') return true
  const parts = hostname.split('.')
  return parts.length === 4
    && parts[0] === '127'
    && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

const STYLE = `
.drg-page{max-width:720px;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:12px;font-family:var(--dsw-font-family)}
.drg-header{display:flex;flex-direction:column;gap:4px;align-items:flex-start}
.drg-title-row{display:flex;align-items:center;gap:10px}
.drg-header h2{margin:0;font-size:18px;line-height:26px;font-weight:600}
.drg-header p{margin:0;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.drg-header p.drg-unsaved-hint{color:var(--dsw-alias-state-warn-label)}
.drg-status{display:inline-flex;align-items:center;gap:5px;flex:none;white-space:nowrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.drg-status::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-dimmed)}
.drg-status-running::before{background:var(--dsw-alias-state-success-primary)}
.drg-status-failed::before{background:var(--dsw-alias-state-error-primary)}
.drg-status-starting::before,.drg-status-restart-required::before,.drg-status-password-required::before{background:var(--dsw-alias-state-warn-label)}
.drg-page form{display:flex;flex-direction:column;gap:12px}
.drg-setting-list{display:flex;flex-direction:column}
.drg-setting-row{display:flex;align-items:center;gap:8px;padding:16px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}
.drg-setting-copy{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:48px}
.drg-setting-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}
.drg-setting-description{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.drg-switch{position:relative;flex:none;width:40px;height:22px;padding:0;border:0;border-radius:11px;background:var(--dsw-alias-bg-module-platform);cursor:pointer;transition:background .16s}
.drg-switch span{position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground);box-shadow:var(--dsw-shadow-lv1);transition:transform .16s}
.drg-switch-on{background:var(--dsw-alias-button-primary-fill)}
.drg-switch-on span{transform:translateX(18px)}
.drg-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.drg-section{display:flex;flex-direction:column;gap:14px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:14px 16px;background:transparent}
.drg-section h3{margin:0;font-size:14px;line-height:22px;font-weight:500}
.drg-section>.drg-setting-row:first-child{padding-top:0}
.drg-section>.drg-setting-row:last-child{padding-bottom:0;border-bottom:0}
.drg-address-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
.drg-address-card{display:grid;gap:10px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-3)}
.drg-address-card img{justify-self:center;width:112px;max-width:100%;height:auto;background:#fff;padding:5px;border-radius:8px}
.drg-address-card code{overflow-wrap:anywhere;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.drg-address-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;line-height:22px}
.drg-address-head span{font-size:10px;color:var(--dsw-alias-label-dimmed)}
.drg-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.drg-field{display:flex;flex-direction:column;gap:6px;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.drg-field input,.drg-field textarea{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:0 8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;font-weight:400;line-height:22px;outline:none}
.drg-field input{height:32px}
.drg-field textarea{min-height:104px;padding:7px 8px;resize:vertical;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)}
.drg-field input:focus,.drg-field textarea:focus{border-color:var(--dsw-alias-brand-primary)}
.drg-field small,.drg-muted{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:18px;margin:0}
.drg-warning,.drg-notice,.drg-error{margin:0;border-radius:8px;padding:9px 12px;font-size:12px;line-height:18px}
.drg-warning{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-state-warn-label)}
.drg-notice{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}
.drg-error{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}
.drg-actions{display:flex;justify-content:flex-end;gap:8px;padding-top:4px}
.drg-primary,.drg-secondary{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 14px;border:none;border-radius:18px;font:inherit;font-size:14px;line-height:22px;cursor:pointer}
.drg-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.drg-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.drg-secondary{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary)}
.drg-secondary:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.drg-primary:disabled,.drg-secondary:disabled{opacity:.4;cursor:default}
.drg-sidebar-logout{flex:none;display:flex;align-items:center;gap:8px;width:calc(100% + 4px);height:42px;margin:4px -2px;padding:0 10px 0 8px;box-sizing:border-box;border:none;border-radius:12px;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;font-weight:400;line-height:22px;cursor:pointer;overflow:hidden}
.drg-sidebar-logout:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.drg-sidebar-logout:disabled{color:var(--dsw-alias-label-dimmed);cursor:wait}
.drg-sidebar-logout svg{flex:none}.drg-sidebar-logout span{min-width:0;overflow:hidden;white-space:nowrap}
.drg-sidebar-logout-rail{justify-content:center;gap:0;width:36px;height:36px;margin:8px 0 10px;padding:0;border-radius:50%}
@media(max-width:600px){.drg-columns{grid-template-columns:1fr}.drg-setting-copy{padding-right:16px}.drg-address-grid{grid-template-columns:1fr}}
`
