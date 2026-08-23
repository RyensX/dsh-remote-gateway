import { createHash, randomBytes } from 'node:crypto'

export const HTTP_COOKIE_NAME = 'dsh-remote-gateway-session'
export const HTTPS_COOKIE_NAME = '__Host-dsh-remote-gateway-session'
const MAX_LOGIN_FAILURES = 5
const LOGIN_BACKOFF_BASE_MS = 60_000
const LOGIN_BACKOFF_MAX_MS = 60 * 60_000
const LOGIN_FAILURE_RESET_MS = 24 * 60 * 60_000
const MAX_FAILURE_ENTRIES = 4_096
const MAX_SESSIONS_PER_IP = 16
const MAX_CONCURRENT_PASSWORD_ATTEMPTS = 2
const ABSOLUTE_SESSION_TTL_MS = 7 * 24 * 60 * 60_000

export interface AuthenticatedSession {
  ip: string
  origin: string
  tokenDigest: string
}

interface SessionRecord extends AuthenticatedSession {
  createdAt: number
  lastActivityAt: number
  idleExpiresAt: number
  absoluteExpiresAt: number
  closers: Set<() => void>
  timer?: ReturnType<typeof setTimeout>
}

export type PasswordAttemptPermit =
  | { allowed: false; retryAfterSeconds: number }
  | { allowed: true; release: () => void }

interface LoginFailureState {
  consecutiveFailures: number
  lastFailureAt: number
  lockedUntil: number
}

function digestToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url')
}

function parseCookies(header: string | undefined): Map<string, string> {
  const result = new Map<string, string>()
  for (const part of header?.split(';') ?? []) {
    const at = part.indexOf('=')
    if (at <= 0) continue
    result.set(part.slice(0, at).trim(), part.slice(at + 1).trim())
  }
  return result
}

/** In-memory per-token sessions bound to the client IP and exact public origin. */
export class AuthSessionManager {
  private readonly sessions = new Map<string, SessionRecord>()
  private readonly sessionsByIp = new Map<string, Set<string>>()
  private readonly failures = new Map<string, LoginFailureState>()
  private readonly activePasswordAttempts = new Set<string>()
  private activePasswordAttemptCount = 0
  private lastFailurePruneAt = Number.NEGATIVE_INFINITY
  private ttlMs: number

  constructor(ttlMinutes: number, private readonly now: () => number = Date.now) {
    this.ttlMs = ttlMinutes * 60_000
  }

  create(ip: string, origin: string, secure: boolean): { session: AuthenticatedSession; cookie: string } {
    const token = randomBytes(32).toString('base64url')
    const tokenDigest = digestToken(token)
    const now = this.now()
    let ipSessions = this.sessionsByIp.get(ip)
    if (ipSessions === undefined) {
      ipSessions = new Set()
      this.sessionsByIp.set(ip, ipSessions)
    }
    while (ipSessions.size >= MAX_SESSIONS_PER_IP) {
      const oldest = [...ipSessions]
        .map(digest => this.sessions.get(digest))
        .filter((record): record is SessionRecord => record !== undefined)
        .sort((left, right) => left.createdAt - right.createdAt)[0]
      if (oldest === undefined) break
      this.invalidateToken(oldest.tokenDigest)
    }
    const record: SessionRecord = {
      ip,
      origin,
      tokenDigest,
      createdAt: now,
      lastActivityAt: now,
      idleExpiresAt: now + this.ttlMs,
      absoluteExpiresAt: now + ABSOLUTE_SESSION_TTL_MS,
      closers: new Set(),
    }
    this.sessions.set(tokenDigest, record)
    ipSessions.add(tokenDigest)
    this.arm(record)
    this.failures.delete(ip)
    const cookieName = secure ? HTTPS_COOKIE_NAME : HTTP_COOKIE_NAME
    const cookie = `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`
    return { session: { ip, origin, tokenDigest }, cookie }
  }

  authenticate(ip: string, origin: string, cookieHeader: string | undefined): AuthenticatedSession | undefined {
    const cookies = parseCookies(cookieHeader)
    const cookieName = origin.startsWith('https://') ? HTTPS_COOKIE_NAME : HTTP_COOKIE_NAME
    const token = cookies.get(cookieName)
    if (token === undefined) return undefined
    const tokenDigest = digestToken(token)
    const record = this.sessions.get(tokenDigest)
    if (record === undefined || record.ip !== ip || record.origin !== origin) return undefined
    if (this.expiresAt(record) <= this.now()) {
      this.invalidateToken(tokenDigest)
      return undefined
    }
    return { ip, origin, tokenDigest }
  }

  touch(session: AuthenticatedSession): void {
    const record = this.sessionRecord(session)
    if (record === undefined) return
    const now = this.now()
    if (this.expiresAt(record) <= now) {
      this.invalidateToken(record.tokenDigest)
      return
    }
    record.lastActivityAt = now
    record.idleExpiresAt = now + this.ttlMs
    this.arm(record)
  }

  track(session: AuthenticatedSession, close: () => void): () => void {
    const record = this.sessionRecord(session)
    if (record === undefined) return () => {}
    record.closers.add(close)
    return () => { record.closers.delete(close) }
  }

  logout(session: AuthenticatedSession): void {
    const record = this.sessionRecord(session)
    if (record !== undefined) this.invalidateToken(record.tokenDigest)
  }

  updateTtl(ttlMinutes: number): void {
    this.ttlMs = ttlMinutes * 60_000
    for (const record of this.sessions.values()) {
      record.idleExpiresAt = record.lastActivityAt + this.ttlMs
      if (this.expiresAt(record) <= this.now()) this.invalidateToken(record.tokenDigest)
      else this.arm(record)
    }
  }

  invalidateDisallowed(isAllowed: (ip: string) => boolean): void {
    for (const ip of this.sessionsByIp.keys()) {
      if (!isAllowed(ip)) this.invalidateIp(ip)
    }
  }

  invalidateAll(): void {
    for (const digest of this.sessions.keys()) this.invalidateToken(digest)
  }

  retryAfterSeconds(ip: string): number | undefined {
    const now = this.now()
    this.pruneFailures(now)
    const state = this.failures.get(ip)
    if (state === undefined) return undefined
    if (state.lockedUntil <= now) return undefined
    return Math.max(1, Math.ceil((state.lockedUntil - now) / 1000))
  }

  passwordAttemptRetryAfterSeconds(ip: string): number | undefined {
    return this.retryAfterSeconds(ip)
      ?? (this.activePasswordAttempts.has(ip)
        || this.activePasswordAttemptCount >= MAX_CONCURRENT_PASSWORD_ATTEMPTS ? 1 : undefined)
  }

  beginPasswordAttempt(ip: string): PasswordAttemptPermit {
    const retryAfterSeconds = this.passwordAttemptRetryAfterSeconds(ip)
    if (retryAfterSeconds !== undefined) return { allowed: false, retryAfterSeconds }
    this.activePasswordAttempts.add(ip)
    this.activePasswordAttemptCount += 1
    let active = true
    return {
      allowed: true,
      release: () => {
        if (!active) return
        active = false
        this.activePasswordAttempts.delete(ip)
        this.activePasswordAttemptCount = Math.max(0, this.activePasswordAttemptCount - 1)
      },
    }
  }

  /** 记录一次密码错误；达到阈值后按 IP 执行有上限的指数退避。 */
  recordFailure(ip: string): number | undefined {
    const now = this.now()
    const currentRetry = this.retryAfterSeconds(ip)
    if (currentRetry !== undefined) return currentRetry
    const previous = this.failures.get(ip)
    const reset = previous === undefined || now - previous.lastFailureAt >= LOGIN_FAILURE_RESET_MS
    const consecutiveFailures = reset ? 1 : previous.consecutiveFailures + 1
    const backoffLevel = consecutiveFailures - MAX_LOGIN_FAILURES
    const lockMs = backoffLevel < 0
      ? 0
      : Math.min(LOGIN_BACKOFF_MAX_MS, LOGIN_BACKOFF_BASE_MS * 2 ** Math.min(backoffLevel, 30))
    const state: LoginFailureState = {
      consecutiveFailures,
      lastFailureAt: now,
      lockedUntil: now + lockMs,
    }
    this.failures.delete(ip)
    this.failures.set(ip, state)
    this.pruneFailures(now, this.failures.size > MAX_FAILURE_ENTRIES)
    return lockMs === 0 ? undefined : Math.ceil(lockMs / 1000)
  }

  clearFailures(ip: string): void {
    this.failures.delete(ip)
  }

  dispose(): void {
    this.invalidateAll()
    this.failures.clear()
    this.activePasswordAttempts.clear()
    this.activePasswordAttemptCount = 0
  }

  private sessionRecord(session: AuthenticatedSession): SessionRecord | undefined {
    const record = this.sessions.get(session.tokenDigest)
    return record?.ip === session.ip && record.origin === session.origin ? record : undefined
  }

  private expiresAt(record: SessionRecord): number {
    return Math.min(record.idleExpiresAt, record.absoluteExpiresAt)
  }

  private arm(record: SessionRecord): void {
    if (record.timer !== undefined) clearTimeout(record.timer)
    record.timer = setTimeout(() => {
      const remaining = this.expiresAt(record) - this.now()
      if (remaining > 0) {
        this.arm(record)
        return
      }
      this.invalidateToken(record.tokenDigest)
    }, Math.max(1, this.expiresAt(record) - this.now()))
    record.timer.unref?.()
  }

  private invalidateIp(ip: string): void {
    for (const digest of this.sessionsByIp.get(ip) ?? []) this.invalidateToken(digest)
  }

  private invalidateToken(tokenDigest: string): void {
    const record = this.sessions.get(tokenDigest)
    if (record === undefined) return
    if (record.timer !== undefined) clearTimeout(record.timer)
    this.sessions.delete(tokenDigest)
    const ipSessions = this.sessionsByIp.get(record.ip)
    ipSessions?.delete(tokenDigest)
    if (ipSessions?.size === 0) this.sessionsByIp.delete(record.ip)
    for (const close of record.closers) {
      try {
        close()
      } catch {
        // Connection cleanup is best-effort; every tracked transport also owns its normal close path.
      }
    }
  }

  private pruneFailures(now: number, force = false): void {
    if (!force && now - this.lastFailurePruneAt < 60_000) return
    this.lastFailurePruneAt = now
    for (const [ip, state] of this.failures) {
      if (state.lockedUntil <= now && now - state.lastFailureAt >= LOGIN_FAILURE_RESET_MS) {
        this.failures.delete(ip)
      }
    }
    while (this.failures.size > MAX_FAILURE_ENTRIES) {
      const oldest = this.failures.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.failures.delete(oldest)
    }
  }
}

/** Strip only this plugin's cookies before the request reaches DSH. */
export function stripGatewayCookies(header: string | undefined): string | undefined {
  const kept = (header?.split(';') ?? [])
    .map(part => part.trim())
    .filter(part => !part.startsWith(`${HTTP_COOKIE_NAME}=`) && !part.startsWith(`${HTTPS_COOKIE_NAME}=`))
  return kept.length === 0 ? undefined : kept.join('; ')
}

/** Expire both possible cookie names when logging out or changing protocol. */
export function clearSessionCookies(): string[] {
  return [
    `${HTTP_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
    `${HTTPS_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=0`,
  ]
}
