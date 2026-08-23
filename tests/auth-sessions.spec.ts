import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AuthSessionManager, HTTP_COOKIE_NAME, clearSessionCookies, stripGatewayCookies,
} from '../src/auth-sessions.ts'

const ORIGIN = 'http://gateway.test:3080'

describe('IP-bound gateway sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-23T00:00:00Z'))
  })
  afterEach(() => { vi.useRealTimers() })

  it('requires both the cookie and the original IP', () => {
    const sessions = new AuthSessionManager(180)
    const created = sessions.create('192.168.1.10', ORIGIN, false)
    expect(created.cookie).toContain(`${HTTP_COOKIE_NAME}=`)
    expect(sessions.authenticate('192.168.1.10', ORIGIN, created.cookie)).toEqual(created.session)
    expect(sessions.authenticate('192.168.1.11', ORIGIN, created.cookie)).toBeUndefined()
    expect(sessions.authenticate('192.168.1.10', 'http://gateway.test:4080', created.cookie)).toBeUndefined()
    sessions.dispose()
  })

  it('expires each browser token independently on one IP', () => {
    const sessions = new AuthSessionManager(1)
    const first = sessions.create('192.168.1.10', ORIGIN, false)
    const second = sessions.create('192.168.1.10', ORIGIN, false)
    vi.advanceTimersByTime(50_000)
    sessions.touch(first.session)
    vi.advanceTimersByTime(20_000)
    expect(sessions.authenticate('192.168.1.10', ORIGIN, second.cookie)).toBeUndefined()
    expect(sessions.authenticate('192.168.1.10', ORIGIN, first.cookie)).toEqual(first.session)
    sessions.dispose()
  })

  it('closes tracked streams when policy or password invalidates the IP', () => {
    const sessions = new AuthSessionManager(180)
    const created = sessions.create('10.0.0.5', ORIGIN, false)
    const close = vi.fn()
    sessions.track(created.session, close)
    sessions.invalidateDisallowed(ip => ip !== '10.0.0.5')
    expect(close).toHaveBeenCalledOnce()
    expect(sessions.authenticate('10.0.0.5', ORIGIN, created.cookie)).toBeUndefined()
  })

  it('locks only the failing IP and exponentially backs off after five failures', () => {
    const sessions = new AuthSessionManager(180)
    for (let count = 0; count < 4; count += 1) {
      expect(sessions.recordFailure('10.0.0.7')).toBeUndefined()
    }
    expect(sessions.recordFailure('10.0.0.7')).toBe(60)
    expect(sessions.retryAfterSeconds('10.0.0.7')).toBe(60)
    expect(sessions.retryAfterSeconds('10.0.0.8')).toBeUndefined()

    vi.advanceTimersByTime(60_000)
    expect(sessions.retryAfterSeconds('10.0.0.7')).toBeUndefined()
    expect(sessions.recordFailure('10.0.0.7')).toBe(120)
    expect(sessions.retryAfterSeconds('10.0.0.7')).toBe(120)
    sessions.dispose()
  })

  it('does not extend an active lock and caps backoff at one hour', () => {
    const sessions = new AuthSessionManager(180)
    for (let count = 0; count < 5; count += 1) sessions.recordFailure('10.0.0.7')
    vi.advanceTimersByTime(1_000)
    expect(sessions.recordFailure('10.0.0.7')).toBe(59)
    expect(sessions.retryAfterSeconds('10.0.0.7')).toBe(59)

    for (const expectedSeconds of [120, 240, 480, 960, 1920, 3600, 3600]) {
      vi.advanceTimersByTime((sessions.retryAfterSeconds('10.0.0.7') ?? 0) * 1_000)
      expect(sessions.recordFailure('10.0.0.7')).toBe(expectedSeconds)
    }
    sessions.dispose()
  })

  it('clears backoff after a successful login or 24 quiet hours', () => {
    const sessions = new AuthSessionManager(3_000)
    for (let count = 0; count < 4; count += 1) sessions.recordFailure('10.0.0.7')
    const created = sessions.create('10.0.0.7', ORIGIN, false)
    expect(sessions.retryAfterSeconds('10.0.0.7')).toBeUndefined()
    for (let count = 0; count < 4; count += 1) sessions.recordFailure('10.0.0.7')
    vi.advanceTimersByTime(24 * 60 * 60_000)
    expect(sessions.recordFailure('10.0.0.7')).toBeUndefined()
    expect(sessions.retryAfterSeconds('10.0.0.7')).toBeUndefined()
    expect(sessions.authenticate('10.0.0.7', ORIGIN, created.cookie)).toEqual(created.session)
    sessions.dispose()
  })

  it('strips only gateway cookies', () => {
    expect(stripGatewayCookies(`other=1; ${HTTP_COOKIE_NAME}=secret; keep=2`)).toBe('other=1; keep=2')
    expect(clearSessionCookies()).toHaveLength(2)
  })

  it('closes only the logged-out token transports even when the IP has another session', () => {
    const sessions = new AuthSessionManager(180)
    const first = sessions.create('10.0.0.9', ORIGIN, false)
    const second = sessions.create('10.0.0.9', ORIGIN, false)
    const close = vi.fn()
    sessions.track(first.session, close)

    sessions.logout(first.session)

    expect(close).toHaveBeenCalledOnce()
    expect(sessions.authenticate('10.0.0.9', ORIGIN, first.cookie)).toBeUndefined()
    expect(sessions.authenticate('10.0.0.9', ORIGIN, second.cookie)).toEqual(second.session)
    sessions.dispose()
  })

  it('allows at most one password KDF attempt per IP and a bounded global total', () => {
    const sessions = new AuthSessionManager(180)
    const first = sessions.beginPasswordAttempt('10.0.0.1')
    expect(first.allowed).toBe(true)
    expect(sessions.beginPasswordAttempt('10.0.0.1')).toMatchObject({ allowed: false })
    const second = sessions.beginPasswordAttempt('10.0.0.2')
    expect(second.allowed).toBe(true)
    expect(sessions.beginPasswordAttempt('10.0.0.3')).toMatchObject({ allowed: false })
    if (first.allowed) first.release()
    if (second.allowed) second.release()
    expect(sessions.beginPasswordAttempt('10.0.0.3').allowed).toBe(true)
    sessions.dispose()
  })

  it('bounds remembered failure IPs and evicts the oldest state', () => {
    const sessions = new AuthSessionManager(180)
    for (let count = 0; count < 5; count += 1) sessions.recordFailure('2001:db8::old')
    expect(sessions.retryAfterSeconds('2001:db8::old')).toBe(60)
    for (let index = 0; index <= 4_096; index += 1) {
      sessions.recordFailure(`2001:db8::${index.toString(16)}`)
    }
    expect(sessions.retryAfterSeconds('2001:db8::old')).toBeUndefined()
    sessions.dispose()
  })

  it('enforces a seven-day absolute lifetime even when activity slides idle expiry', () => {
    const sessions = new AuthSessionManager(7 * 24 * 60)
    const created = sessions.create('10.0.0.10', ORIGIN, false)
    vi.advanceTimersByTime(6 * 24 * 60 * 60_000)
    sessions.touch(created.session)
    vi.advanceTimersByTime(24 * 60 * 60_000)
    expect(sessions.authenticate('10.0.0.10', ORIGIN, created.cookie)).toBeUndefined()
    sessions.dispose()
  })
})
