const COMPAT_MARKER = 'data-dsh-remote-gateway-compat'

// 局域网 HTTP 不属于浏览器安全上下文，Chromium 会隐藏 crypto.randomUUID。
// DSH 在首次 RPC 前依赖它，因此用仍可用的 CSPRNG getRandomValues 补齐 UUID v4。
const RANDOM_UUID_COMPAT = `<script ${COMPAT_MARKER}>(()=>{
const crypto=globalThis.crypto
if(!crypto||typeof crypto.randomUUID==='function'||typeof crypto.getRandomValues!=='function')return
const hex=[]
for(let i=0;i<256;i+=1)hex.push(i.toString(16).padStart(2,'0'))
Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=>{
  const bytes=crypto.getRandomValues(new Uint8Array(16))
  bytes[6]=(bytes[6]&15)|64
  bytes[8]=(bytes[8]&63)|128
  return hex[bytes[0]]+hex[bytes[1]]+hex[bytes[2]]+hex[bytes[3]]+'-'+hex[bytes[4]]+hex[bytes[5]]+'-'+hex[bytes[6]]+hex[bytes[7]]+'-'+hex[bytes[8]]+hex[bytes[9]]+'-'+hex[bytes[10]]+hex[bytes[11]]+hex[bytes[12]]+hex[bytes[13]]+hex[bytes[14]]+hex[bytes[15]]
}})
})()</script>`

/** 在 DSH 引导脚本之前安装非安全上下文所需的最小浏览器兼容层。 */
export function injectBrowserCompatibility(html: string): string {
  if (html.includes(COMPAT_MARKER)) return html
  const head = /<head(?:\s[^>]*)?>/i.exec(html)
  if (head?.index === undefined) return html
  const at = head.index + head[0].length
  return `${html.slice(0, at)}${RANDOM_UUID_COMPAT}${html.slice(at)}`
}
