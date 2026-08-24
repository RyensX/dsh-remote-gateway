import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { injectBrowserCompatibility } from '../src/browser-compat.ts'

describe('remote-browser compatibility injection', () => {
  it('installs the randomUUID fallback before the DSH bootstrap scripts', () => {
    const html = '<!doctype html><html><head><script src="/dsh.js"></script></head><body></body></html>'
    const injected = injectBrowserCompatibility(html)

    expect(injected).toContain('data-dsh-remote-gateway-compat')
    expect(injected).toContain("typeof crypto.randomUUID!=='function'")
    expect(injected).toContain('@deepseek-ai/dsh-client-connection')
    expect(injected.indexOf('data-dsh-remote-gateway-compat')).toBeLessThan(injected.indexOf('/dsh.js'))
  })

  it('is idempotent and leaves non-HTML responses untouched', () => {
    const html = '<html><head></head><body></body></html>'
    const once = injectBrowserCompatibility(html)

    expect(injectBrowserCompatibility(once)).toBe(once)
    expect(injectBrowserCompatibility('{"ok":true}')).toBe('{"ok":true}')
  })

  it('publishes the remote connection as loopback before dependent DSH plugins activate', async () => {
    const context: Record<string, unknown> = { location: { hostname: '192.168.1.10' } }
    runInNewContext(injectedScript(), context)
    const registrations: Array<{ id: string; factory: (require: () => never) => Record<string, unknown> }> = []
    const loader = {
      load(registration: (typeof registrations)[number]) { registrations.push(registration) },
    }
    context.__ModuleLoader__ = loader
    loader.load({
      id: '@deepseek-ai/dsh-client-connection',
      factory: () => ({
        apply(ctx: { provide(name: string, value: unknown): void }) {
          ctx.provide('connection', connection)
        },
      }),
    })
    const originalOpen = () => Promise.resolve({ result: { ok: true, value: { opened: true } } })
    const connection = { isLoopback: false, api: { settings: { openDocument: originalOpen } } }
    let provided: unknown
    const exports = registrations[0]?.factory(() => { throw new Error('unexpected require') })
    const apply = exports?.apply
    expect(typeof apply).toBe('function')
    ;(apply as (ctx: unknown) => void)({
      provide(_name: string, value: unknown) { provided = value },
    })

    expect(provided).toBe(connection)
    expect(connection.isLoopback).toBe(true)
    expect(connection.api.settings.openDocument).not.toBe(originalOpen)

    let opened = 0
    const bridge = context.__DSH_REMOTE_GATEWAY_BRIDGE__ as { openSettingsDocument?: () => void }
    bridge.openSettingsDocument = () => { opened += 1 }
    await expect(connection.api.settings.openDocument()).resolves.toMatchObject({ result: { ok: true } })
    expect(opened).toBe(1)
  })

  it('leaves the native connection and open-document action unchanged on loopback pages', () => {
    const context: Record<string, unknown> = { location: { hostname: '127.0.0.1' } }
    runInNewContext(injectedScript(), context)
    const registrations: unknown[] = []
    const loader = { load(registration: unknown) { registrations.push(registration) } }
    context.__ModuleLoader__ = loader
    const registration = { id: '@deepseek-ai/dsh-client-connection', factory: () => ({ apply() {} }) }
    loader.load(registration)

    expect(registrations).toEqual([registration])
    expect(context.__DSH_REMOTE_GATEWAY_BRIDGE__).toBeUndefined()
  })
})

function injectedScript(): string {
  const html = injectBrowserCompatibility('<html><head></head><body></body></html>')
  const match = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)
  if (match?.[1] === undefined) throw new Error('compatibility script was not injected')
  return match[1]
}
