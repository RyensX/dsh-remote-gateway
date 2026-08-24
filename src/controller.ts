import { createSecureContext } from 'node:tls'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { AccessPolicy, isLocalAddress, normalizeIp } from './access-policy.ts'
import { buildAccessAddresses } from './access-addresses.ts'
import { AuthSessionManager, type AuthenticatedSession } from './auth-sessions.ts'
import { ConfigSchema, publicConfig, resolveConfig } from './config.ts'
import { CsrfTokenManager } from './csrf.ts'
import { GatewayListener } from './listener.ts'
import { hashPassword, verifyPassword } from './password-store.ts'
import { ReverseProxy, writeSocketResponse } from './reverse-proxy.ts'
import { AdminRouter } from './admin-router.ts'
import { readTlsMaterial } from './tls-files.ts'
import { RemoteDirectoryBrowser } from './remote-directory-browser.ts'
import { RemoteSettingsDocument } from './remote-settings-document.ts'
import type { GatewayHostContext, SettingsNamespace, SettingsPathOp, SettingsScope } from './dsh-host.ts'
import type {
  ActiveListenerConfig, Config, GatewayAccessAddress, GatewayConfigUpdate, GatewayConfigView,
  GatewayRuntimeStatus, PublicGatewayFailure, RemoteDirectoryListing, ResolvedGatewayConfig,
  RemoteSettingsDocumentView,
} from './types.ts'
import { ROUTE_PREFIX, SETTINGS_NAMESPACE } from './types.ts'
import type { LoginPageAddress } from './login-page.ts'
import { gatewayErrorText, resolveGatewayLocale, type GatewayLocale } from './locale.ts'

const NS = SETTINGS_NAMESPACE as SettingsNamespace
const LOCALE_NS = 'locale' as SettingsNamespace
const LISTENER_RESPONSE_DRAIN_MS = 75

export type GatewayLoginResult =
  | { kind: 'success'; session: AuthenticatedSession; cookie: string }
  | { kind: 'invalid'; retryAfterSeconds?: number }
  | { kind: 'rate-limited'; retryAfterSeconds: number }

/** Owns Settings, authentication, the public listener, and both management route mounts. */
export class RemoteGatewayController {
  readonly admin: AdminRouter
  private desired: ResolvedGatewayConfig
  private active: ActiveListenerConfig | undefined
  private activeSettings: ResolvedGatewayConfig | undefined
  private status: GatewayRuntimeStatus = 'starting'
  private failure: PublicGatewayFailure | undefined
  private revision = 0
  private restartRequiredFields: string[] = []
  private addresses: GatewayAccessAddress[] = []
  private readonly policy: AccessPolicy
  private readonly sessions: AuthSessionManager
  private readonly csrf = new CsrfTokenManager()
  private readonly directoryBrowser = new RemoteDirectoryBrowser()
  private readonly settingsDocument: RemoteSettingsDocument
  private readonly listener: GatewayListener
  private readonly proxy: ReverseProxy
  private readonly scope: SettingsScope<Config>
  private readonly stopWatch: () => void
  private listenerReconcileTimer: ReturnType<typeof setTimeout> | undefined
  private listenerTransition: Promise<void> = Promise.resolve()
  private disposed = false

  constructor(private readonly ctx: GatewayHostContext, composition: Config) {
    this.scope = ctx.settings.register(NS, ConfigSchema, {
      base: composition,
      applies: 'live',
      validate: value => { void resolveConfig(value) },
    })
    this.desired = resolveConfig(this.scope.get())
    this.policy = new AccessPolicy(this.desired.ipAllowlist)
    this.sessions = new AuthSessionManager(this.desired.authTtlMinutes)
    this.settingsDocument = new RemoteSettingsDocument(ctx.settings)
    this.proxy = new ReverseProxy(ctx.webServer.port, this.sessions, error => this.logWarning(error))
    this.admin = new AdminRouter(this)
    this.listener = new GatewayListener(
      (request, response) => this.handleOuterRequest(request, response),
      (request, socket, head) => this.handleOuterUpgrade(request, socket, head),
      error => this.recordListenerError(error),
    )
    this.refreshRevision()
    this.stopWatch = this.scope.watch(async (next, previous) => {
      await this.adopt(resolveConfig(next), resolveConfig(previous))
    })
  }

  async start(): Promise<void> {
    if (!this.desired.enabled) {
      this.status = 'disabled'
      return
    }
    if (!this.passwordConfigured()) {
      this.status = 'password-required'
      return
    }
    await this.openListener()
  }

  private async openListener(): Promise<void> {
    if (this.disposed || !this.desired.enabled || !this.passwordConfigured() || this.active !== undefined) return
    const settingsAtStart = this.desired
    try {
      this.active = await this.listener.start(settingsAtStart)
      this.activeSettings = { ...settingsAtStart, port: this.active.port }
      this.addresses = await buildAccessAddresses(this.active)
      if (settingsAtStart.port === undefined && this.desired.port === undefined) {
        await this.scope.update({ port: this.active.port })
        this.desired = resolveConfig(this.scope.get())
        this.refreshRevision()
      }
      this.recomputeStatus()
      for (const address of this.addresses) this.ctx.logger.info('dsh-remote-gateway: %s', address.url)
    } catch (error) {
      await this.listener.close()
      this.failure = classifyListenerFailure(error)
      this.status = 'failed'
      this.logWarning(error)
    }
    if (!this.desired.enabled || !this.passwordConfigured()) this.scheduleListenerReconcile(0)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.status = 'stopping'
    this.stopWatch()
    if (this.listenerReconcileTimer !== undefined) clearTimeout(this.listenerReconcileTimer)
    await this.listenerTransition.catch(() => undefined)
    this.sessions.dispose()
    await this.listener.close()
  }

  async handleDirectAdmin(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const ip = normalizeIp(request.socket.remoteAddress)
    const origin = gatewayRequestOrigin(request)
    if (ip === undefined || origin === undefined || !isLocalAddress(ip) || !trustedLocalRequest(request, origin)) {
      response.writeHead(403)
      response.end('forbidden')
      return
    }
    await this.admin.handle(request, response, {
      mode: 'local-direct',
      ip,
      origin,
      local: true,
      secure: isEncrypted(request.socket),
    })
  }

  passwordConfigured(): boolean {
    return this.desired.passwordHash !== undefined
  }

  getSession(ip: string, origin: string, request: IncomingMessage): AuthenticatedSession | undefined {
    return this.sessions.authenticate(ip, origin, request.headers.cookie)
  }

  touchSession(session: AuthenticatedSession): void {
    this.sessions.touch(session)
  }

  /** 为仅限已认证网关会话的浏览器选择器列出一个宿主机目录。 */
  listRemoteDirectory(path?: string): Promise<RemoteDirectoryListing> {
    return this.directoryBrowser.list(path)
  }

  /** 为仅限已认证网关会话的浏览器选择器新建一个子目录。 */
  createRemoteDirectory(path: string, name: string): Promise<string> {
    return this.directoryBrowser.createDirectory(path, name)
  }

  /** 读取 provider 自己声明的配置文件，不向浏览器暴露宿主机路径。 */
  readRemoteSettingsDocument(): Promise<RemoteSettingsDocumentView> {
    return this.settingsDocument.read()
  }

  /** 用内容摘要防止远程编辑器覆盖其他写入方刚提交的版本。 */
  writeRemoteSettingsDocument(content: string, expectedRevision: string): Promise<RemoteSettingsDocumentView> {
    return this.settingsDocument.write(content, expectedRevision)
  }

  loginRetryAfter(ip: string): number | undefined {
    return this.sessions.retryAfterSeconds(ip)
  }

  async login(ip: string, origin: string, password: string, secure: boolean): Promise<GatewayLoginResult> {
    const permit = this.sessions.beginPasswordAttempt(ip)
    if (!permit.allowed) return { kind: 'rate-limited', retryAfterSeconds: permit.retryAfterSeconds }
    try {
      const encoded = this.desired.passwordHash
      if (encoded === undefined || !await verifyPassword(password, encoded)) {
        const retryAfterSeconds = this.sessions.recordFailure(ip)
        return {
          kind: 'invalid',
          ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
        }
      }
      const created = this.sessions.create(ip, origin, secure)
      return { kind: 'success', ...created }
    } finally {
      permit.release()
    }
  }

  createSessionAfterSetup(ip: string, origin: string, secure: boolean): { session: AuthenticatedSession; cookie: string } {
    return this.sessions.create(ip, origin, secure)
  }

  logout(session: AuthenticatedSession): void {
    this.sessions.logout(session)
  }

  issueCsrfToken(ip: string, origin: string, session?: AuthenticatedSession): string {
    return this.csrf.issue(ip, origin, session?.tokenDigest)
  }

  verifyCsrfToken(ip: string, origin: string, session: AuthenticatedSession | undefined, candidate: string | undefined): boolean {
    return this.csrf.verify(ip, origin, session?.tokenDigest, candidate)
  }

  /** 读取 DSH 的显式语言偏好；未设置时按浏览器语言解析并默认英文。 */
  locale(acceptLanguage: string | readonly string[] | undefined): GatewayLocale {
    const value = this.ctx.settings.get(LOCALE_NS)
    const preference = typeof value === 'object' && value !== null
      ? (value as { preference?: unknown }).preference
      : undefined
    return resolveGatewayLocale(preference, acceptLanguage)
  }

  /** The first password is configured through the loopback-only native DSH listener. */
  localSetupAddress(): LoginPageAddress {
    return {
      url: `http://127.0.0.1:${String(this.ctx.webServer.port)}${ROUTE_PREFIX}/login`,
      family: 'ipv4',
    }
  }

  async setupPassword(password: string, confirmation: string): Promise<void> {
    if (this.passwordConfigured()) {
      throw new GatewayHttpError(409, 'PASSWORD_ALREADY_CONFIGURED', 'The gateway password is already configured.')
    }
    if (password !== confirmation) {
      throw new GatewayHttpError(400, 'PASSWORD_CONFIRMATION_MISMATCH', 'The passwords do not match.')
    }
    const passwordHash = await hashPassword(password)
    const revision = this.currentRevision()
    try {
      await this.ctx.settings.mutate(NS, [{ op: 'set', path: ['passwordHash'], value: passwordHash }], revision)
    } catch (error) {
      if (isSettingsConflict(error)) throw new GatewayHttpError(409, 'SETTINGS_CONFLICT', error.message)
      throw error
    }
    await this.adopt(resolveConfig(this.scope.get()), this.desired)
  }

  async view(mode: GatewayConfigView['mode']): Promise<GatewayConfigView> {
    await this.refreshAddresses()
    // desired.enabled 是对外状态的最终依据，避免异步关停期间暴露陈旧的运行态。
    const status = this.desired.enabled ? this.status : 'disabled'
    return {
      revision: this.currentRevision(),
      mode,
      passwordConfigured: this.passwordConfigured(),
      desired: publicConfig(this.desired),
      ...(this.desired.enabled && this.active !== undefined ? { active: this.active } : {}),
      restartRequiredFields: [...this.restartRequiredFields],
      accessAddresses: [...this.addresses],
      status,
      ...(this.failure === undefined ? {} : { failure: this.failure }),
    }
  }

  async update(
    update: GatewayConfigUpdate,
    mode: GatewayConfigView['mode'],
    ip: string,
    session: AuthenticatedSession | undefined,
  ): Promise<GatewayConfigView> {
    const previous = this.desired
    let passwordHash = previous.passwordHash
    if (update.passwordChange !== undefined) {
      const change = update.passwordChange
      if (change.newPassword !== change.confirmation) {
        throw new GatewayHttpError(400, 'PASSWORD_CONFIRMATION_MISMATCH', 'The passwords do not match.')
      }
      const permit = this.sessions.beginPasswordAttempt(ip)
      if (!permit.allowed) {
        throw new GatewayHttpError(
          429,
          'PASSWORD_ATTEMPT_LIMITED',
          `Too many password operations. Try again in ${String(permit.retryAfterSeconds)} seconds.`,
          { seconds: permit.retryAfterSeconds },
        )
      }
      try {
        if (mode === 'gateway-authenticated') {
          if (session === undefined) {
            throw new GatewayHttpError(401, 'REAUTHENTICATION_REQUIRED', 'Please authenticate again.')
          }
          if (change.currentPassword === undefined || passwordHash === undefined
            || !await verifyPassword(change.currentPassword, passwordHash)) {
            this.sessions.recordFailure(ip)
            throw new GatewayHttpError(403, 'CURRENT_PASSWORD_INVALID', 'The current password is incorrect.')
          }
        }
        passwordHash = await hashPassword(change.newPassword)
        this.sessions.clearFailures(ip)
      } finally {
        permit.release()
      }
    }
    const candidate = resolveConfig({
      enabled: update.enabled,
      listenAddress: update.listenAddress,
      port: update.port,
      ...(passwordHash === undefined ? {} : { passwordHash }),
      ipAllowlist: update.ipAllowlist,
      allowedHosts: update.allowedHosts,
      authTtlMinutes: update.authTtlMinutes,
      tls: update.tls,
    })
    await validateTlsFiles(candidate)
    const ops: SettingsPathOp[] = [
      { op: 'set', path: ['enabled'], value: candidate.enabled },
      { op: 'set', path: ['listenAddress'], value: candidate.listenAddress },
      { op: 'set', path: ['port'], value: candidate.port },
      { op: 'set', path: ['ipAllowlist'], value: candidate.ipAllowlist },
      { op: 'set', path: ['allowedHosts'], value: candidate.allowedHosts },
      { op: 'set', path: ['authTtlMinutes'], value: candidate.authTtlMinutes },
      { op: 'set', path: ['tls'], value: candidate.tls },
      ...(passwordHash === previous.passwordHash
        ? []
        : [{ op: 'set' as const, path: ['passwordHash'], value: passwordHash }]),
    ]
    try {
      await this.ctx.settings.mutate(NS, ops, update.expectedRevision)
    } catch (error) {
      if (isSettingsConflict(error)) throw new GatewayHttpError(409, 'SETTINGS_CONFLICT', error.message)
      throw error
    }
    await this.adopt(resolveConfig(this.scope.get()), previous)
    return this.view(mode)
  }

  private async handleOuterRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (isEncrypted(request.socket)) {
      response.setHeader('strict-transport-security', 'max-age=31536000')
    }
    if (!this.desired.enabled) {
      response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
      response.end('gateway disabled')
      return
    }
    const origin = gatewayRequestOrigin(request, this.desired.allowedHosts)
    if (origin === undefined) {
      rejectHttpRequest(response, 421, 'invalid gateway authority')
      return
    }
    const ip = normalizeIp(request.socket.remoteAddress)
    if (ip === undefined) {
      response.writeHead(400)
      response.end('invalid client address')
      return
    }
    if (!this.policy.isAllowed(ip)) {
      response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('forbidden')
      return
    }
    const session = this.getSession(ip, origin, request)
    const pathname = new URL(request.url ?? '/', 'http://gateway.invalid').pathname
    if (pathname === ROUTE_PREFIX || pathname.startsWith(`${ROUTE_PREFIX}/`)) {
      // Management writes have session-bound CSRF tokens. Fetch Metadata is deliberately not
      // required here because some browsers omit Origin and Referer on same-origin login forms.
      await this.admin.handle(request, response, {
        mode: 'gateway-authenticated',
        ip,
        origin,
        local: isLocalAddress(ip),
        secure: isEncrypted(request.socket),
        ...(session === undefined ? {} : { session }),
      })
      return
    }
    if (!this.passwordConfigured() || session === undefined) {
      rejectUnauthenticated(request, response, this.locale(request.headers['accept-language']))
      return
    }
    if (!trustedBrowserRequest(request, origin, false)) {
      rejectHttpRequest(response, 403, 'cross-origin request forbidden')
      return
    }
    if (!isLocalAddress(ip) && isBlockedRemoteNativePath(pathname)) {
      rejectHttpRequest(response, 403, 'native desktop action is unavailable through the remote gateway')
      return
    }
    this.proxy.proxyHttp(request, response, session)
  }

  private handleOuterUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (!this.desired.enabled) {
      writeSocketResponse(socket, 503, 'gateway disabled', { connection: 'close' })
      socket.end('gateway disabled')
      return
    }
    const origin = gatewayRequestOrigin(request, this.desired.allowedHosts)
    if (origin === undefined) {
      writeSocketResponse(socket, 421, 'invalid gateway authority', { connection: 'close' })
      socket.end('invalid gateway authority')
      return
    }
    const ip = normalizeIp(request.socket.remoteAddress)
    if (ip === undefined || !this.policy.isAllowed(ip)) {
      writeSocketResponse(socket, 403, 'forbidden', { connection: 'close' })
      socket.end('forbidden')
      return
    }
    if (!trustedBrowserRequest(request, origin, true)) {
      writeSocketResponse(socket, 403, 'cross-origin upgrade forbidden', { connection: 'close' })
      socket.end('cross-origin upgrade forbidden')
      return
    }
    if (!validWebSocketUpgrade(request)) {
      writeSocketResponse(socket, 400, 'invalid websocket upgrade', { connection: 'close' })
      socket.end('invalid websocket upgrade')
      return
    }
    const session = this.getSession(ip, origin, request)
    if (!this.passwordConfigured() || session === undefined) {
      writeSocketResponse(socket, 401, 'authentication required', { connection: 'close' })
      socket.end('authentication required')
      return
    }
    this.proxy.proxyUpgrade(request, socket, head, session)
  }

  private async adopt(next: ResolvedGatewayConfig, _previous: ResolvedGatewayConfig): Promise<void> {
    const current = this.desired
    this.desired = next
    this.policy.update(next.ipAllowlist)
    this.sessions.updateTtl(next.authTtlMinutes)
    this.sessions.invalidateDisallowed(ip => this.policy.isAllowed(ip))
    const passwordChanged = next.passwordHash !== current.passwordHash
    if (passwordChanged) this.sessions.invalidateAll()
    if (next.allowedHosts.join('\0') !== current.allowedHosts.join('\0')) this.sessions.invalidateAll()
    this.refreshRevision()
    const listenerAvailabilityChanged = next.enabled !== current.enabled
      || (next.passwordHash === undefined) !== (current.passwordHash === undefined)
    if (listenerAvailabilityChanged) {
      this.failure = undefined
      this.restartRequiredFields = []
      if (next.enabled && next.passwordHash !== undefined) {
        this.status = 'starting'
        this.scheduleListenerReconcile(0)
      } else {
        // 先让当前 Settings 响应写回浏览器，再释放监听端口。
        this.status = next.enabled ? 'password-required' : 'disabled'
        this.addresses = []
        this.sessions.invalidateAll()
        this.scheduleListenerReconcile(LISTENER_RESPONSE_DRAIN_MS)
      }
      return
    }
    if (this.active === undefined && next.enabled && next.passwordHash !== undefined) {
      this.failure = undefined
      this.status = 'starting'
      this.scheduleListenerReconcile(0)
      return
    }
    if (this.active !== undefined && !listenerSettingsEqual(next, this.activeSettings)) {
      this.failure = undefined
      this.status = 'starting'
      // Let a settings response leave the old socket before the listener closes it.
      this.scheduleListenerReconcile(LISTENER_RESPONSE_DRAIN_MS)
      return
    }
    this.recomputeStatus()
  }

  private recomputeStatus(): void {
    if (!this.desired.enabled) {
      this.restartRequiredFields = []
      this.failure = undefined
      this.status = 'disabled'
      return
    }
    if (!this.passwordConfigured()) {
      this.restartRequiredFields = []
      this.failure = undefined
      this.status = 'password-required'
      return
    }
    if (this.active === undefined) {
      if (this.status !== 'failed') this.status = 'starting'
      return
    }
    this.restartRequiredFields = []
    this.failure = undefined
    this.status = listenerSettingsEqual(this.desired, this.activeSettings)
      ? 'running'
      : 'starting'
  }

  private currentRevision(): number {
    this.refreshRevision()
    return this.revision
  }

  private refreshRevision(): void {
    const descriptor = this.ctx.settings.describe({ redactSecrets: true }).find(entry => entry.ns === NS)
    if (descriptor !== undefined) this.revision = descriptor.revision
  }

  private logWarning(error: unknown): void {
    this.ctx.logger.warn(error instanceof Error ? error : new Error(String(error)))
  }

  private recordListenerError(error: Error): void {
    if (!this.desired.enabled) return
    this.failure = classifyListenerFailure(error)
    this.status = 'failed'
    this.logWarning(error)
  }

  private async refreshAddresses(): Promise<void> {
    if (!this.desired.enabled) {
      this.addresses = []
      return
    }
    if (this.active === undefined) return
    this.addresses = await buildAccessAddresses(this.active)
  }

  /** 合并快速开关操作，并串行处理监听器的关闭和重新绑定。 */
  private scheduleListenerReconcile(delayMs: number): void {
    if (this.disposed) return
    if (this.listenerReconcileTimer !== undefined) clearTimeout(this.listenerReconcileTimer)
    this.listenerReconcileTimer = setTimeout(() => {
      this.listenerReconcileTimer = undefined
      this.listenerTransition = this.listenerTransition
        .then(() => this.reconcileListener())
        .catch((error: unknown) => {
          if (!this.disposed) {
            this.failure = classifyListenerFailure(error)
            this.status = 'failed'
            this.logWarning(error)
          }
        })
    }, delayMs)
    this.listenerReconcileTimer.unref?.()
  }

  private async reconcileListener(): Promise<void> {
    if (this.disposed) return
    if (!this.desired.enabled || !this.passwordConfigured()) {
      await this.listener.close()
      this.active = undefined
      this.activeSettings = undefined
      this.addresses = []
      this.recomputeStatus()
      return
    }
    if (this.active === undefined) {
      await this.openListener()
      return
    }
    if (listenerSettingsEqual(this.desired, this.activeSettings)) {
      this.recomputeStatus()
      return
    }
    await this.reconfigureListener()
  }

  private async reconfigureListener(): Promise<void> {
    const fallbackSettings = this.activeSettings
    if (fallbackSettings === undefined) {
      await this.listener.close()
      this.active = undefined
      await this.openListener()
      return
    }
    const settingsAtStart = this.desired
    this.status = 'starting'
    this.failure = undefined
    const result = await this.listener.reconfigure(settingsAtStart, fallbackSettings)
    if (result.interrupted || result.ok) this.sessions.invalidateAll()
    this.active = result.active
    if (result.ok) {
      this.activeSettings = { ...settingsAtStart, port: result.active.port }
      this.addresses = await buildAccessAddresses(result.active)
      this.recomputeStatus()
      for (const address of this.addresses) this.ctx.logger.info('dsh-remote-gateway: %s', address.url)
    } else {
      this.activeSettings = result.active === undefined
        ? undefined
        : { ...fallbackSettings, port: result.active.port }
      this.addresses = result.active === undefined ? [] : await buildAccessAddresses(result.active)
      this.failure = classifyListenerFailure(result.error)
      this.status = 'failed'
      this.logWarning(result.error)
    }
    // A newer save may have arrived while the previous socket transition was in progress.
    if (!sameListenerSettings(this.desired, settingsAtStart)) this.scheduleListenerReconcile(0)
  }
}

/** 远程页面由插件提供页内替代品；本机监听器不会经过这条网关边界。 */
export function isBlockedRemoteNativePath(pathname: string): boolean {
  return pathname === '/api/settings.openDocument' || pathname === '/api/host.pickDirectory'
}

function listenerSettingsEqual(
  desired: ResolvedGatewayConfig,
  active: ResolvedGatewayConfig | undefined,
): boolean {
  return active !== undefined && sameListenerSettings(desired, active)
}

function sameListenerSettings(left: ResolvedGatewayConfig, right: ResolvedGatewayConfig): boolean {
  return left.listenAddress === right.listenAddress
    && left.port === right.port
    && left.tls.enabled === right.tls.enabled
    && left.tls.certPath === right.tls.certPath
    && left.tls.keyPath === right.tls.keyPath
}

export class GatewayHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly params?: Readonly<Record<string, string | number>>,
  ) {
    super(message)
    this.name = 'GatewayHttpError'
  }
}

function trustedLocalRequest(request: IncomingMessage, requestOrigin: string): boolean {
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).origin === requestOrigin
  } catch {
    return false
  }
}

/** Resolve and validate the public origin from the real listener port and a local-address Host header. */
export function gatewayRequestOrigin(
  request: IncomingMessage,
  allowedHosts: readonly string[] = [],
): string | undefined {
  const host = request.headers.host
  const localPort = request.socket.localPort
  if (host === undefined || localPort === undefined || /[\s/\\?#@]/.test(host)) return undefined
  const protocol = isEncrypted(request.socket) ? 'https:' : 'http:'
  let parsed: URL
  try {
    parsed = new URL(`${protocol}//${host}`)
  } catch {
    return undefined
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '')
  const normalizedHost = normalizeIp(hostname)
  const trustedExplicitHost = allowedHosts.includes(normalizedHost ?? hostname.toLowerCase())
  if (hostname !== 'localhost' && !trustedExplicitHost
    && (normalizedHost === undefined || !isLocalAddress(normalizedHost))) return undefined
  const port = parsed.port === '' ? (protocol === 'https:' ? 443 : 80) : Number(parsed.port)
  if (port !== localPort) return undefined

  const rawTarget = request.url ?? '/'
  if (rawTarget.startsWith('//') || rawTarget.includes('\\') || containsHttpControl(rawTarget)) return undefined
  if (/^[a-z][a-z\d+.-]*:/i.test(rawTarget)) {
    try {
      if (new URL(rawTarget).origin !== parsed.origin) return undefined
    } catch {
      return undefined
    }
  }
  return parsed.origin
}

/** SameSite cookies are not same-origin protection; validate browser metadata before proxying authority. */
export function trustedBrowserRequest(
  request: IncomingMessage,
  requestOrigin: string,
  upgrade: boolean,
): boolean {
  const safeNavigation = !upgrade
    && (request.method === 'GET' || request.method === 'HEAD')
    && (request.headers['sec-fetch-mode'] === 'navigate' || request.headers['sec-fetch-dest'] === 'document')
  const origin = request.headers.origin
  if (origin !== undefined) {
    try {
      // An exact Origin is stronger evidence than Fetch Metadata, whose value can describe the pre-redirect initiator.
      if (new URL(origin).origin === requestOrigin) return true
    } catch {
      // A sandboxed/null Origin is acceptable only for a safe top-level navigation.
    }
    return safeNavigation && origin === 'null'
  }
  const fetchSite = request.headers['sec-fetch-site']
  if (fetchSite === undefined || fetchSite === 'same-origin' || fetchSite === 'none') return true
  const referer = request.headers.referer
  if (referer !== undefined) {
    try {
      if (new URL(referer).origin === requestOrigin) return true
    } catch {
      return false
    }
  }
  return safeNavigation
}

function validWebSocketUpgrade(request: IncomingMessage): boolean {
  return request.method === 'GET'
    && request.headers.upgrade?.toLowerCase() === 'websocket'
    && request.headers['content-length'] === undefined
    && request.headers['transfer-encoding'] === undefined
}

function isEncrypted(socket: IncomingMessage['socket']): boolean {
  return (socket as IncomingMessage['socket'] & { encrypted?: boolean }).encrypted === true
}

async function validateTlsFiles(config: ResolvedGatewayConfig): Promise<void> {
  if (!config.tls.enabled) return
  const { cert, key } = await readTlsMaterial(config)
  createSecureContext({ cert, key })
}

function classifyListenerFailure(error: unknown): PublicGatewayFailure {
  const value = error as NodeJS.ErrnoException
  const code = value.code === 'EADDRINUSE'
    ? 'GATEWAY_ADDRESS_IN_USE'
    : value.code === 'EADDRNOTAVAIL'
      ? 'GATEWAY_ADDRESS_UNAVAILABLE'
      : /certificate|private key|PEM/i.test(value.message ?? '')
        ? 'GATEWAY_TLS_INVALID'
        : 'GATEWAY_LISTEN_FAILED'
  return { code, message: value.message ?? String(error) }
}

function isSettingsConflict(error: unknown): error is Error & { code: 'SETTINGS_CONFLICT' } {
  return error instanceof Error && (error as Error & { code?: unknown }).code === 'SETTINGS_CONFLICT'
}

function rejectUnauthenticated(
  request: IncomingMessage,
  response: ServerResponse,
  locale: GatewayLocale,
): void {
  const next = safeNext(request.url ?? '/')
  const navigate = (request.method === 'GET' || request.method === 'HEAD')
    && (request.headers['sec-fetch-mode'] === 'navigate'
      || request.headers['sec-fetch-dest'] === 'document'
      || request.headers.accept?.includes('text/html') === true)
  if (navigate) {
    response.writeHead(302, {
      location: `${ROUTE_PREFIX}/login?next=${encodeURIComponent(next)}`,
      'cache-control': 'no-store',
    })
    response.end()
    return
  }
  response.writeHead(401, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify({
    ok: false,
    code: 'AUTH_REQUIRED',
    message: gatewayErrorText(locale, 'AUTH_REQUIRED', 'Authentication is required.'),
  }))
}

export function safeNext(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//')
    || value.includes('\\') || containsHttpControl(value) || /%5c/i.test(value)) return '/'
  try {
    const base = new URL('http://gateway.invalid')
    const parsed = new URL(value, base)
    if (parsed.origin !== base.origin || parsed.pathname.startsWith(ROUTE_PREFIX)) return '/'
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return '/'
  }
}

function rejectHttpRequest(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'close',
  })
  response.end(message)
}

function containsHttpControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}
