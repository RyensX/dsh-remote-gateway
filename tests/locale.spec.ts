import { describe, expect, it } from 'vitest'
import { gatewayErrorText, gatewayText, resolveGatewayLocale } from '../src/locale.ts'

describe('gateway locale', () => {
  it('follows the explicit DSH preference before the browser language', () => {
    expect(resolveGatewayLocale('zh', 'en-US,en;q=0.9')).toBe('zh')
    expect(resolveGatewayLocale('en', 'zh-CN,zh;q=0.9')).toBe('en')
  })

  it('uses the browser language and defaults to English', () => {
    expect(resolveGatewayLocale(undefined, 'zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh')
    expect(resolveGatewayLocale(undefined, 'fr-FR,fr;q=0.9')).toBe('en')
    expect(resolveGatewayLocale(undefined, undefined)).toBe('en')
  })

  it('localizes templates and stable backend error codes', () => {
    expect(gatewayText('en', 'ipLocked', { seconds: 42 })).toContain('42 seconds')
    expect(gatewayText('zh', 'ipLocked', { seconds: 42 })).toContain('42 秒')
    expect(gatewayErrorText('en', 'CURRENT_PASSWORD_INVALID', 'fallback')).toBe('The current password is incorrect.')
    expect(gatewayErrorText('zh', 'CURRENT_PASSWORD_INVALID', 'fallback')).toBe('当前密码不正确。')
  })
})
