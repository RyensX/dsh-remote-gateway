import type { IncomingMessage, ServerResponse } from 'node:http'
import { clearSessionCookies, type AuthenticatedSession } from './auth-sessions.ts'
import { GatewayHttpError, type RemoteGatewayController, safeNext } from './controller.ts'
import { renderLoginPage } from './login-page.ts'
import { RemoteDirectoryBrowserError } from './remote-directory-browser.ts'
import {
  MAX_SETTINGS_DOCUMENT_BYTES, RemoteSettingsDocumentError,
} from './remote-settings-document.ts'
import type { GatewayConfigUpdate } from './types.ts'
import { ROUTE_PREFIX } from './types.ts'
import {
  GatewayValidationError, gatewayErrorText, gatewayText, type GatewayLocale,
} from './locale.ts'

interface AdminRequestContext {
  mode: 'gateway-authenticated' | 'local-direct'
  ip: string
  origin: string
  local: boolean
  secure: boolean
  session?: AuthenticatedSession
}

const FORM_BODY_LIMIT = 16 * 1024
// JSON can escape one UTF-8 source byte as six ASCII bytes (for example U+0001).
const SETTINGS_DOCUMENT_BODY_LIMIT = MAX_SETTINGS_DOCUMENT_BYTES * 6 + 64 * 1024

/** Authentication pages and the package-private settings API. */
export class AdminRouter {
  constructor(private readonly controller: RemoteGatewayController) {}

  async handle(request: IncomingMessage, response: ServerResponse, context: AdminRequestContext): Promise<void> {
    const locale = this.controller.locale(request.headers['accept-language'])
    try {
      const url = new URL(request.url ?? '/', 'http://gateway.invalid')
      const path = url.pathname.slice(ROUTE_PREFIX.length) || '/'
      if (context.session !== undefined && path !== '/api/session') {
        this.controller.touchSession(context.session)
      }
      if (request.method === 'GET' && (path === '/' || path === '/login')) {
        await this.loginPage(response, context, safeNext(url.searchParams.get('next') ?? '/'), locale)
        return
      }
      if (request.method === 'POST' && path === '/setup') {
        const form = await readForm(request)
        this.requireCsrf(context, form.get('_csrf') ?? undefined)
        await this.setup(response, context, form, locale)
        return
      }
      if (request.method === 'POST' && path === '/login') {
        const form = await readForm(request)
        this.requireCsrf(context, form.get('_csrf') ?? undefined)
        await this.login(response, context, form, locale)
        return
      }
      if (request.method === 'POST' && path === '/logout') {
        this.requireCsrf(context, headerValue(request.headers['x-dsh-remote-gateway-csrf']))
        this.requireAuthenticated(context)
        if (context.session !== undefined) this.controller.logout(context.session)
        response.writeHead(303, {
          location: `${ROUTE_PREFIX}/login`,
          'set-cookie': clearSessionCookies(),
          'cache-control': 'no-store',
        })
        response.end()
        return
      }
      if (request.method === 'GET' && path === '/api/session') {
        if (context.mode === 'gateway-authenticated' && context.session === undefined) {
          this.json(response, 401, {
            ok: false,
            code: 'AUTH_REQUIRED',
            message: gatewayErrorText(locale, 'AUTH_REQUIRED', 'Authentication is required.'),
          })
        } else {
          this.json(response, 200, {
            ok: true,
            mode: context.mode,
            csrfToken: this.controller.issueCsrfToken(context.ip, context.origin, context.session),
          })
        }
        return
      }
      if (request.method === 'GET' && path === '/api/config') {
        this.requireAuthenticated(context)
        this.json(response, 200, {
          ok: true,
          value: await this.controller.view(context.mode),
          csrfToken: this.controller.issueCsrfToken(context.ip, context.origin, context.session),
        })
        return
      }
      if (request.method === 'PUT' && path === '/api/config') {
        this.requireCsrf(context, headerValue(request.headers['x-dsh-remote-gateway-csrf']))
        this.requireAuthenticated(context)
        const body = await readJson(request)
        const update = parseConfigUpdate(body)
        const value = await this.controller.update(update, context.mode, context.ip, context.session)
        this.json(response, 200, {
          ok: true,
          value,
          csrfToken: this.controller.issueCsrfToken(context.ip, context.origin, context.session),
        })
        return
      }
      if (request.method === 'GET' && path === '/api/directories') {
        this.requireRemoteAuthenticated(context)
        this.requireCsrf(context, headerValue(request.headers['x-dsh-remote-gateway-csrf']))
        const requestedPath = url.searchParams.get('path') ?? undefined
        this.json(response, 200, {
          ok: true,
          value: await this.controller.listRemoteDirectory(requestedPath),
        })
        return
      }
      if (request.method === 'POST' && path === '/api/directories') {
        this.requireRemoteAuthenticated(context)
        this.requireCsrf(context, headerValue(request.headers['x-dsh-remote-gateway-csrf']))
        const input = parseDirectoryCreate(await readJson(request))
        this.json(response, 200, {
          ok: true,
          value: { path: await this.controller.createRemoteDirectory(input.path, input.name) },
        })
        return
      }
      if (request.method === 'GET' && path === '/api/settings-document') {
        this.requireRemoteAuthenticated(
          context,
          'REMOTE_SETTINGS_EDITOR_REQUIRED',
          'The settings-file editor is available only through the remote gateway.',
        )
        this.requireCsrf(context, headerValue(request.headers['x-dsh-remote-gateway-csrf']))
        this.json(response, 200, {
          ok: true,
          value: await this.controller.readRemoteSettingsDocument(),
        })
        return
      }
      if (request.method === 'PUT' && path === '/api/settings-document') {
        this.requireRemoteAuthenticated(
          context,
          'REMOTE_SETTINGS_EDITOR_REQUIRED',
          'The settings-file editor is available only through the remote gateway.',
        )
        this.requireCsrf(context, headerValue(request.headers['x-dsh-remote-gateway-csrf']))
        const input = parseSettingsDocumentUpdate(await readJson(request, SETTINGS_DOCUMENT_BODY_LIMIT))
        this.json(response, 200, {
          ok: true,
          value: await this.controller.writeRemoteSettingsDocument(input.content, input.expectedRevision),
        })
        return
      }
      response.writeHead(404)
      response.end()
    } catch (error) {
      this.handleError(response, error, locale)
    }
  }

  private async loginPage(
    response: ServerResponse,
    context: AdminRequestContext,
    next: string,
    locale: GatewayLocale,
    error?: string,
    status = 200,
  ): Promise<void> {
    const configured = this.controller.passwordConfigured()
    const kind = configured ? 'login' : context.local ? 'setup' : 'setup-unavailable'
    this.html(response, status, renderLoginPage({
      kind,
      addresses: configured ? [] : [this.controller.localSetupAddress()],
      next,
      csrfToken: this.controller.issueCsrfToken(context.ip, context.origin, context.session),
      ...(error === undefined ? {} : { error }),
      insecure: !context.secure,
      locale,
    }))
  }

  private async setup(
    response: ServerResponse,
    context: AdminRequestContext,
    form: URLSearchParams,
    locale: GatewayLocale,
  ): Promise<void> {
    if (!context.local) {
      throw new GatewayHttpError(
        403,
        'LOCAL_SETUP_REQUIRED',
        'The first password can only be set on the computer running DSH.',
      )
    }
    const password = form.get('password') ?? ''
    const confirmation = form.get('confirmation') ?? ''
    const next = safeNext(form.get('next') ?? '/')
    try {
      await this.controller.setupPassword(password, confirmation)
    } catch (error) {
      if (error instanceof GatewayHttpError || error instanceof GatewayValidationError) {
        await this.loginPage(
          response,
          context,
          next,
          locale,
          gatewayErrorText(locale, error.code, error.message, error.params),
        )
        return
      }
      throw error
    }
    const login = this.controller.createSessionAfterSetup(context.ip, context.origin, context.secure)
    response.setHeader('set-cookie', login.cookie)
    this.html(response, 200, renderLoginPage({
      kind: 'setup-success',
      addresses: [this.controller.localSetupAddress()],
      next,
      insecure: !context.secure,
      locale,
    }))
  }

  private async login(
    response: ServerResponse,
    context: AdminRequestContext,
    form: URLSearchParams,
    locale: GatewayLocale,
  ): Promise<void> {
    if (!this.controller.passwordConfigured()) {
      await this.loginPage(response, context, '/', locale)
      return
    }
    const next = safeNext(form.get('next') ?? '/')
    const retryAfter = this.controller.loginRetryAfter(context.ip)
    if (retryAfter !== undefined) {
      response.setHeader('retry-after', String(retryAfter))
      await this.loginPage(
        response,
        context,
        next,
        locale,
        gatewayText(locale, 'ipLocked', { seconds: retryAfter }),
        429,
      )
      return
    }
    const password = form.get('password') ?? ''
    const result = await this.controller.login(context.ip, context.origin, password, context.secure)
    if (result.kind !== 'success') {
      const lockedFor = result.retryAfterSeconds
      if (result.kind === 'rate-limited') {
        response.setHeader('retry-after', String(result.retryAfterSeconds))
        await this.loginPage(
          response,
          context,
          next,
          locale,
          gatewayText(locale, 'passwordBusy', { seconds: result.retryAfterSeconds }),
          429,
        )
      } else if (lockedFor === undefined) {
        await this.loginPage(response, context, next, locale, gatewayText(locale, 'incorrectPassword'))
      } else {
        response.setHeader('retry-after', String(lockedFor))
        await this.loginPage(
          response,
          context,
          next,
          locale,
          gatewayText(locale, 'incorrectPasswordLocked', { seconds: lockedFor }),
          429,
        )
      }
      return
    }
    response.writeHead(303, {
      location: next,
      'set-cookie': result.cookie,
      'cache-control': 'no-store',
    })
    response.end()
  }

  private requireAuthenticated(context: AdminRequestContext): void {
    if (context.mode === 'gateway-authenticated' && context.session === undefined) {
      throw new GatewayHttpError(401, 'AUTH_REQUIRED', 'Authentication is required.')
    }
  }

  private requireRemoteAuthenticated(
    context: AdminRequestContext,
    code = 'REMOTE_DIRECTORY_BROWSER_REQUIRED',
    message = 'The browser picker is available only through the remote gateway.',
  ): void {
    this.requireAuthenticated(context)
    if (context.mode !== 'gateway-authenticated') {
      throw new GatewayHttpError(403, code, message)
    }
  }

  private requireCsrf(context: AdminRequestContext, candidate: string | undefined): void {
    if (!this.controller.verifyCsrfToken(context.ip, context.origin, context.session, candidate)) {
      throw new GatewayHttpError(403, 'CSRF_TOKEN_INVALID', 'Page verification has expired. Refresh and try again.')
    }
  }

  private handleError(response: ServerResponse, error: unknown, locale: GatewayLocale): void {
    if (response.headersSent) {
      response.destroy(error instanceof Error ? error : undefined)
      return
    }
    if (error instanceof GatewayHttpError) {
      if (error.status === 429 && typeof error.params?.seconds === 'number') {
        response.setHeader('retry-after', String(error.params.seconds))
      }
      this.json(response, error.status, {
        ok: false,
        code: error.code,
        message: gatewayErrorText(locale, error.code, error.message, error.params),
      })
      return
    }
    if (error instanceof GatewayValidationError) {
      this.json(response, 400, {
        ok: false,
        code: error.code,
        message: gatewayErrorText(locale, error.code, error.message, error.params),
      })
      return
    }
    if (error instanceof RemoteDirectoryBrowserError) {
      this.json(response, error.status, {
        ok: false,
        code: error.code,
        message: gatewayErrorText(locale, error.code, error.message, error.params),
      })
      return
    }
    if (error instanceof RemoteSettingsDocumentError) {
      this.json(response, error.status, {
        ok: false,
        code: error.code,
        message: gatewayErrorText(locale, error.code, error.message, error.params),
      })
      return
    }
    this.json(response, 500, {
      ok: false,
      code: 'INTERNAL_ERROR',
      message: gatewayErrorText(locale, 'INTERNAL_ERROR', 'Internal gateway error.'),
    })
  }

  private html(response: ServerResponse, status: number, html: string): void {
    response.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    })
    response.end(html)
  }

  private json(response: ServerResponse, status: number, value: unknown): void {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    response.end(JSON.stringify(value))
  }
}

async function readBody(request: IncomingMessage, limit = FORM_BODY_LIMIT): Promise<Buffer> {
  const declaredLength = request.headers['content-length']
  if (declaredLength !== undefined) {
    if (!/^\d+$/.test(declaredLength)) {
      throw new GatewayHttpError(400, 'INVALID_CONTENT_LENGTH', 'Invalid Content-Length header.')
    }
    if (declaredLength.length > String(limit).length
      || Number(declaredLength) > limit) {
      throw new GatewayHttpError(400, 'BODY_TOO_LARGE', 'The request body is too large.')
    }
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > limit) throw new GatewayHttpError(400, 'BODY_TOO_LARGE', 'The request body is too large.')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  const contentType = request.headers['content-type']?.split(';', 1)[0]
  if (contentType !== 'application/x-www-form-urlencoded') {
    throw new GatewayHttpError(400, 'INVALID_CONTENT_TYPE', 'Invalid form format.')
  }
  return new URLSearchParams((await readBody(request)).toString('utf8'))
}

async function readJson(request: IncomingMessage, limit = FORM_BODY_LIMIT): Promise<unknown> {
  const contentType = request.headers['content-type']?.split(';', 1)[0]
  if (contentType !== 'application/json') {
    throw new GatewayHttpError(400, 'JSON_CONTENT_TYPE_REQUIRED', 'Content-Type must be application/json.')
  }
  const body = await readBody(request, limit)
  try {
    return JSON.parse(body.toString('utf8')) as unknown
  } catch {
    throw new GatewayHttpError(400, 'INVALID_JSON', 'Invalid JSON.')
  }
}

function parseConfigUpdate(value: unknown): GatewayConfigUpdate {
  if (!isRecord(value) || typeof value.expectedRevision !== 'number'
    || typeof value.enabled !== 'boolean'
    || typeof value.listenAddress !== 'string' || typeof value.port !== 'number'
    || !Array.isArray(value.ipAllowlist) || value.ipAllowlist.some(entry => typeof entry !== 'string')
    || !Array.isArray(value.allowedHosts) || value.allowedHosts.some(entry => typeof entry !== 'string')
    || typeof value.authTtlMinutes !== 'number' || !isRecord(value.tls)
    || typeof value.tls.enabled !== 'boolean') {
    throw new GatewayHttpError(400, 'INVALID_CONFIG', 'Invalid gateway configuration fields.')
  }
  const tls = {
    enabled: value.tls.enabled,
    ...(typeof value.tls.certPath === 'string' ? { certPath: value.tls.certPath } : {}),
    ...(typeof value.tls.keyPath === 'string' ? { keyPath: value.tls.keyPath } : {}),
  }
  let passwordChange: GatewayConfigUpdate['passwordChange']
  if (value.passwordChange !== undefined) {
    if (!isRecord(value.passwordChange)
      || typeof value.passwordChange.newPassword !== 'string'
      || typeof value.passwordChange.confirmation !== 'string') {
      throw new GatewayHttpError(400, 'INVALID_PASSWORD_CHANGE', 'Invalid password-change fields.')
    }
    passwordChange = {
      ...(typeof value.passwordChange.currentPassword === 'string'
        ? { currentPassword: value.passwordChange.currentPassword }
        : {}),
      newPassword: value.passwordChange.newPassword,
      confirmation: value.passwordChange.confirmation,
    }
  }
  return {
    expectedRevision: value.expectedRevision,
    enabled: value.enabled,
    listenAddress: value.listenAddress,
    port: value.port,
    ipAllowlist: [...value.ipAllowlist] as string[],
    allowedHosts: [...value.allowedHosts] as string[],
    authTtlMinutes: value.authTtlMinutes,
    tls,
    ...(passwordChange === undefined ? {} : { passwordChange }),
  }
}

function parseDirectoryCreate(value: unknown): { path: string; name: string } {
  if (!isRecord(value) || typeof value.path !== 'string' || typeof value.name !== 'string') {
    throw new GatewayHttpError(400, 'INVALID_DIRECTORY_CREATE', 'Invalid folder creation fields.')
  }
  return { path: value.path, name: value.name }
}

function parseSettingsDocumentUpdate(value: unknown): { content: string; expectedRevision: string } {
  if (!isRecord(value) || typeof value.content !== 'string' || typeof value.expectedRevision !== 'string'
    || !/^[a-f\d]{64}$/.test(value.expectedRevision)) {
    throw new GatewayHttpError(
      400,
      'INVALID_SETTINGS_DOCUMENT_UPDATE',
      'Invalid settings-document update fields.',
    )
  }
  return { content: value.content, expectedRevision: value.expectedRevision }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}
