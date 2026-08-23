import { describe, expect, it } from 'vitest'
import { injectBrowserCompatibility } from '../src/browser-compat.ts'

describe('remote-browser compatibility injection', () => {
  it('installs the randomUUID fallback before the DSH bootstrap scripts', () => {
    const html = '<!doctype html><html><head><script src="/dsh.js"></script></head><body></body></html>'
    const injected = injectBrowserCompatibility(html)

    expect(injected).toContain('data-dsh-remote-gateway-compat')
    expect(injected).toContain("typeof crypto.randomUUID==='function'")
    expect(injected.indexOf('data-dsh-remote-gateway-compat')).toBeLessThan(injected.indexOf('/dsh.js'))
  })

  it('is idempotent and leaves non-HTML responses untouched', () => {
    const html = '<html><head></head><body></body></html>'
    const once = injectBrowserCompatibility(html)

    expect(injectBrowserCompatibility(once)).toBe(once)
    expect(injectBrowserCompatibility('{"ok":true}')).toBe('{"ok":true}')
  })
})
