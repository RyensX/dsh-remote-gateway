import { gatewayText, type GatewayLocale, type GatewayTextKey } from './locale.ts'

export interface LoginPageAddress {
  url: string
  family: 'ipv4' | 'ipv6'
}

export interface LoginPageOptions {
  kind: 'login' | 'setup' | 'setup-unavailable' | 'setup-success'
  addresses: readonly LoginPageAddress[]
  next: string
  csrfToken?: string
  error?: string
  insecure: boolean
  locale: GatewayLocale
}

/** 渲染不依赖 DSH 前端资源的独立认证页。 */
export function renderLoginPage(options: LoginPageOptions): string {
  const t = (key: GatewayTextKey): string => gatewayText(options.locale, key)
  return `<!doctype html>
<html lang="${options.locale === 'zh' ? 'zh-CN' : 'en'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#ffffff">
  <title>${t('documentTitle')}</title>
  <style>${STYLE}</style>
</head>
<body>
  <main class="entry">
    <section class="panel" aria-labelledby="page-title">
      <h1 id="page-title">DSH</h1>
      <p class="status">${descriptionFor(options.kind, options.locale)}</p>
      ${options.insecure ? `<p class="message warning">${t('insecureWarning')}</p>` : ''}
      ${renderContent(options, t)}
      ${renderAddresses(options.addresses, t)}
    </section>
  </main>
  <footer>
    <span>@Ryens</span>
    <span class="repository">
      <svg class="github-icon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 .7a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2.23c-3.22.7-3.9-1.37-3.9-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.16.08 1.78 1.2 1.78 1.2 1.04 1.77 2.72 1.26 3.38.96.1-.75.4-1.26.74-1.55-2.57-.29-5.28-1.29-5.28-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.04 0 0 .97-.31 3.16 1.18A10.98 10.98 0 0 1 12 6.14c.98 0 1.95.13 2.87.39 2.2-1.49 3.16-1.18 3.16-1.18.63 1.58.23 2.75.11 3.04.74.8 1.19 1.83 1.19 3.08 0 4.4-2.71 5.38-5.29 5.67.42.36.79 1.07.79 2.16v3.25c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .7Z" />
      </svg>
      <a href="https://github.com/RyensX/dsh-remote-gateway" target="_blank" rel="noopener noreferrer">dsh-remote-gateway</a>
    </span>
  </footer>
</body>
</html>`
}

function descriptionFor(kind: LoginPageOptions['kind'], locale: GatewayLocale): string {
  if (kind === 'login') return gatewayText(locale, 'loginDescription')
  if (kind === 'setup') return gatewayText(locale, 'setupDescription')
  if (kind === 'setup-success') return gatewayText(locale, 'setupSuccessDescription')
  return gatewayText(locale, 'setupUnavailableDescription')
}

function renderContent(options: LoginPageOptions, t: (key: GatewayTextKey) => string): string {
  if (options.kind === 'login') {
    return `<form method="post" action="/dsh-remote-gateway/login" autocomplete="on">
      <input type="hidden" name="_csrf" value="${escapeHtml(options.csrfToken ?? '')}">
      <input type="hidden" name="next" value="${escapeHtml(options.next)}">
      <label for="password">${t('accessPassword')}</label>
      <input id="password" name="password" type="password" autocomplete="current-password" placeholder="${t('passwordPlaceholder')}" required autofocus>
      <button type="submit">${t('enter')}</button>
      ${renderError(options.error)}
    </form>`
  }

  if (options.kind === 'setup') {
    return `<form method="post" action="/dsh-remote-gateway/setup" autocomplete="on">
      <input type="hidden" name="_csrf" value="${escapeHtml(options.csrfToken ?? '')}">
      <input type="hidden" name="next" value="${escapeHtml(options.next)}">
      <label for="password">${t('setAccessPassword')}</label>
      <input id="password" name="password" type="password" autocomplete="new-password" placeholder="${t('minimumPasswordPlaceholder')}" minlength="15" required autofocus>
      <label for="confirmation">${t('confirmAccessPassword')}</label>
      <input id="confirmation" name="confirmation" type="password" autocomplete="new-password" placeholder="${t('confirmationPlaceholder')}" minlength="15" required>
      <p class="hint">${t('passwordHashHint')}</p>
      <button type="submit">${t('finishSetup')}</button>
      ${renderError(options.error)}
    </form>`
  }

  if (options.kind === 'setup-success') {
    return `<a class="button" href="${escapeHtml(options.next)}">${t('enterDsh')}</a>${renderError(options.error)}`
  }

  return `<p class="message notice">${t('localSetupNotice')}</p>${renderError(options.error)}`
}

function renderError(error: string | undefined): string {
  return error === undefined ? '' : `<p class="error" role="alert">${escapeHtml(error)}</p>`
}

function renderAddresses(addresses: readonly LoginPageAddress[], t: (key: GatewayTextKey) => string): string {
  if (addresses.length === 0) return ''
  return `<section class="addresses" aria-labelledby="addresses-title">
    <div class="section-heading">
      <h2 id="addresses-title">${t('localSetupTitle')}</h2>
      <p class="hint">${t('localSetupHint')}</p>
    </div>
    <div class="address-list">${addresses.map((address, index) => `<div class="address-item">
      <label for="address-${String(index)}">${t('localSetupAddress')}</label>
      <input id="address-${String(index)}" class="address-value" aria-label="${t('localSetupAddress')}" readonly value="${escapeHtml(address.url)}">
    </div>`).join('')}</div>
  </section>`
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const STYLE = `
:root{color-scheme:light;--surface:#fff;--surface-under:#f4f4f5;--input:#fff;--text:#1a1c1f;--secondary:#6b7280;--tertiary:rgba(26,28,31,.49);--border:rgba(26,28,31,.12);--focus:#0a84ff;--button:#1a1c1f;--button-text:#fff;--button-hover:#34363a;--warning-bg:#fff8e7;--warning-text:#7a5700;--error:#b42318;--notice-bg:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;font-size:14px;line-height:20px}
*{box-sizing:border-box}html,body{margin:0;width:100%;min-height:100%;background:var(--surface);color:var(--text)}body{min-height:100vh;min-height:100dvh}button,input{font:inherit}
.entry{min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;padding-top:max(24px,env(safe-area-inset-top));padding-bottom:max(64px,calc(env(safe-area-inset-bottom) + 64px));background:var(--surface)}
.panel{width:min(420px,100%);min-width:0;border:1px solid var(--border);border-radius:12.5px;background:rgba(255,255,255,.92);box-shadow:rgba(26,28,31,.08) 0 18px 48px,rgba(26,28,31,.06) 0 2px 8px;padding:22px;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}
h1{margin:0;font-size:18px;font-weight:600;line-height:24px;letter-spacing:0}.status{margin:8px 0 0;color:var(--secondary);font-size:13px;line-height:18px}
form{display:grid;margin-top:18px}label{display:block;margin-bottom:8px;color:var(--tertiary);font-size:13px;line-height:18px}form label:not(:first-of-type){margin-top:14px}
input{width:100%;height:36px;border:1px solid var(--border);border-radius:10px;background:var(--input);color:var(--text);padding:8px 11px;outline:none}input:focus{border-color:var(--focus);box-shadow:0 0 0 3px rgba(10,132,255,.16)}input::placeholder{color:var(--tertiary)}
button,.button{display:flex;align-items:center;justify-content:center;width:100%;height:36px;margin-top:12px;border:1px solid transparent;border-radius:12.5px;background:var(--button);color:var(--button-text);font-size:13px;font-weight:600;line-height:18px;text-decoration:none;cursor:pointer}button:hover,.button:hover{background:var(--button-hover)}button:active,.button:active{transform:translateY(1px)}
.message{margin:14px 0 0;border-radius:10px;padding:9px 11px;font-size:12px;line-height:18px}.warning{background:var(--warning-bg);color:var(--warning-text)}.notice{background:var(--notice-bg);color:var(--secondary)}.error{margin:12px 0 0;color:var(--error);font-size:13px;line-height:18px}.hint{margin:8px 0 0;color:var(--secondary);font-size:12px;line-height:18px}
.addresses{min-width:0;margin-top:20px;padding-top:18px;border-top:1px solid var(--border)}.section-heading h2{margin:0;font-size:13px;font-weight:600;line-height:18px}.section-heading .hint{margin-top:4px}.address-list,.address-item{min-width:0}.address-list{display:grid;gap:12px;margin-top:14px}.address-item label{margin-bottom:7px}.address-value{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;color:var(--secondary);background:var(--surface-under);cursor:text}
footer{position:fixed;left:0;right:0;bottom:max(16px,calc(env(safe-area-inset-bottom) + 16px));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:var(--secondary);font-size:11px;line-height:16px}footer .repository{display:inline-flex;align-items:center;gap:6px}footer .github-icon{flex:none}footer a{color:inherit;text-decoration:underline;text-underline-offset:2px}footer a:hover{color:var(--text)}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--surface:#151516;--surface-under:#202022;--input:#1c1c1e;--text:#f4f4f5;--secondary:#a1a1aa;--tertiary:rgba(244,244,245,.52);--border:rgba(255,255,255,.12);--focus:#409cff;--button:#f4f4f5;--button-text:#18181b;--button-hover:#dddde0;--warning-bg:#352d17;--warning-text:#f0ce72;--error:#ff8178;--notice-bg:#202022}.panel{background:rgba(28,28,30,.94);box-shadow:rgba(0,0,0,.28) 0 18px 48px,rgba(0,0,0,.18) 0 2px 8px}}
@media(max-width:720px){.entry{grid-template-columns:minmax(0,1fr);place-items:unset;align-items:center;padding-left:18px;padding-right:18px}.panel{justify-self:stretch;width:auto;max-width:none;padding:20px}form{min-width:0}input{font-size:16px}footer{bottom:max(12px,calc(env(safe-area-inset-bottom) + 12px))}}
@media(prefers-reduced-motion:reduce){button:active,.button:active{transform:none}}
`
