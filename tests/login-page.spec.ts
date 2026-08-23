import { describe, expect, it } from 'vitest'
import { renderLoginPage } from '../src/login-page.ts'

describe('authentication page', () => {
  it('shows only the loopback setup URL without a QR code during initialization', () => {
    const html = renderLoginPage({
      kind: 'setup',
      addresses: [{
        family: 'ipv4',
        url: 'http://127.0.0.1:3080/dsh-remote-gateway/login',
      }],
      next: '/',
      csrfToken: 'csrf-token',
      insecure: true,
      locale: 'zh',
    })

    expect(html).toContain('http://127.0.0.1:3080/dsh-remote-gateway/login')
    expect(html).toContain('name="_csrf" value="csrf-token"')
    expect(html).toContain('<title>DSH访问认证</title>')
    expect(html).toContain('<h1 id="page-title">DSH</h1>')
    expect(html).toContain('首次使用前，请先为远程访问设置密码。')
    expect(html).toContain('placeholder="至少 15 个字符"')
    expect(html).not.toContain('<img ')
    expect(html).not.toContain('二维码')
  })

  it('keeps the normal login page focused on authentication only', () => {
    const html = renderLoginPage({
      kind: 'login',
      addresses: [],
      next: '/',
      csrfToken: 'csrf-token',
      insecure: true,
      locale: 'zh',
    })

    expect(html).toContain('>访问密码</label>')
    expect(html).toContain('placeholder="请输入密码"')
    expect(html).toContain('<button type="submit">进入</button>')
    expect(html).toContain('href="https://github.com/RyensX/dsh-remote-gateway"')
    expect(html).toContain('>dsh-remote-gateway</a>')
    expect(html).toContain('<span>@Ryens</span>')
    expect(html).toContain('class="github-icon"')
    expect(html.indexOf('<span>@Ryens</span>')).toBeLessThan(html.indexOf('class="repository"'))
    expect(html).not.toContain('addresses-title')
    expect(html).not.toContain('二维码')
    expect(html).not.toContain('<img ')
  })

  it('shows remote visitors how to complete loopback-only initialization', () => {
    const html = renderLoginPage({
      kind: 'setup-unavailable',
      addresses: [{
        family: 'ipv4',
        url: 'http://127.0.0.1:3080/dsh-remote-gateway/login',
      }],
      next: '/',
      insecure: true,
      locale: 'zh',
    })

    expect(html).toContain('请在运行 DSH 的电脑上打开下方 127.0.0.1 地址完成初始化。')
    expect(html).toContain('http://127.0.0.1:3080/dsh-remote-gateway/login')
    expect(html).not.toContain('<form')
  })

  it('escapes authentication errors rendered into the page', () => {
    const html = renderLoginPage({
      kind: 'login',
      addresses: [],
      next: '/',
      csrfToken: 'csrf-token',
      error: '<script>alert(1)</script>',
      insecure: false,
      locale: 'en',
    })

    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('renders the complete authentication page in English', () => {
    const html = renderLoginPage({
      kind: 'login',
      addresses: [],
      next: '/',
      csrfToken: 'csrf-token',
      insecure: true,
      locale: 'en',
    })

    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<title>DSH Access Authentication</title>')
    expect(html).toContain('Enter the access password.')
    expect(html).toContain('>Access password</label>')
    expect(html).toContain('placeholder="Enter password"')
    expect(html).toContain('<button type="submit">Enter</button>')
    expect(html).toContain('This connection does not use HTTPS.')
    expect(html).not.toContain('请输入')
  })

  it('renders first-time setup guidance and fields in English', () => {
    const html = renderLoginPage({
      kind: 'setup',
      addresses: [{
        family: 'ipv4',
        url: 'http://127.0.0.1:3080/dsh-remote-gateway/login',
      }],
      next: '/',
      csrfToken: 'csrf-token',
      insecure: false,
      locale: 'en',
    })

    expect(html).toContain('Before first use, set a password for remote access.')
    expect(html).toContain('>Set access password</label>')
    expect(html).toContain('>Confirm access password</label>')
    expect(html).toContain('<button type="submit">Finish setup</button>')
    expect(html).toContain('<h2 id="addresses-title">Local setup address</h2>')
    expect(html).not.toContain('首次使用')
  })
})
