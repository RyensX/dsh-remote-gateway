import { describe, expect, it } from 'vitest'
import { CsrfTokenManager } from '../src/csrf.ts'

describe('CSRF tokens', () => {
  it('accepts a token only for the IP that received it', () => {
    const tokens = new CsrfTokenManager()
    const token = tokens.issue('127.0.0.1', 'http://127.0.0.1:3080', 'session-a')

    expect(tokens.verify('127.0.0.1', 'http://127.0.0.1:3080', 'session-a', token)).toBe(true)
    expect(tokens.verify('192.168.1.20', 'http://127.0.0.1:3080', 'session-a', token)).toBe(false)
    expect(tokens.verify('127.0.0.1', 'http://127.0.0.1:4080', 'session-a', token)).toBe(false)
    expect(tokens.verify('127.0.0.1', 'http://127.0.0.1:3080', 'session-b', token)).toBe(false)
  })

  it('rejects missing and modified tokens', () => {
    const tokens = new CsrfTokenManager()
    const token = tokens.issue('127.0.0.1', 'http://127.0.0.1:3080')

    expect(tokens.verify('127.0.0.1', 'http://127.0.0.1:3080', undefined, undefined)).toBe(false)
    expect(tokens.verify('127.0.0.1', 'http://127.0.0.1:3080', undefined, `${token}x`)).toBe(false)
  })
})
