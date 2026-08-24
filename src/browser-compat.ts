const COMPAT_MARKER = 'data-dsh-remote-gateway-compat'

// DSH 的 browser connection 会把地址栏 hostname 固化为 isLoopback，并让所有 Settings
// consumer 据此选择 host/memory。网关认证发生在它之前，因此在 connection service 发布时
// 把已认证的非回环页面标记为本机能力；本机页面完全不进入这条分支。
const CONNECTION_ID = '@deepseek-ai/dsh-client-connection'

// 局域网 HTTP 不属于浏览器安全上下文，Chromium 会隐藏 crypto.randomUUID。
// DSH 在首次 RPC 前依赖它，因此用仍可用的 CSPRNG getRandomValues 补齐 UUID v4。
const BROWSER_COMPAT = `<script ${COMPAT_MARKER}>(()=>{
const crypto=globalThis.crypto
if(crypto&&typeof crypto.randomUUID!=='function'&&typeof crypto.getRandomValues==='function'){
  const hex=[]
  for(let i=0;i<256;i+=1)hex.push(i.toString(16).padStart(2,'0'))
  Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=>{
    const bytes=crypto.getRandomValues(new Uint8Array(16))
    bytes[6]=(bytes[6]&15)|64
    bytes[8]=(bytes[8]&63)|128
    return hex[bytes[0]]+hex[bytes[1]]+hex[bytes[2]]+hex[bytes[3]]+'-'+hex[bytes[4]]+hex[bytes[5]]+'-'+hex[bytes[6]]+hex[bytes[7]]+'-'+hex[bytes[8]]+hex[bytes[9]]+'-'+hex[bytes[10]]+hex[bytes[11]]+hex[bytes[12]]+hex[bytes[13]]+hex[bytes[14]]+hex[bytes[15]]
  }})
}

const hostname=globalThis.location&&globalThis.location.hostname
const parts=typeof hostname==='string'?hostname.split('.'):[]
const loopback=hostname==='localhost'||hostname==='[::1]'||(parts.length===4&&parts[0]==='127'&&parts.every(part=>/^\\d{1,3}$/.test(part)&&Number(part)<=255))
if(loopback||typeof hostname!=='string')return

const bridge=globalThis.__DSH_REMOTE_GATEWAY_BRIDGE__??={}
const patchConnection=(handle)=>{
  if(!handle||typeof handle!=='object')return
  handle.isLoopback=true
  const settings=handle.api&&handle.api.settings
  if(!settings||typeof settings.openDocument!=='function'||settings.openDocument.__dshRemoteGateway)return
  const openDocument=()=>{
    const rpcId=crypto&&typeof crypto.randomUUID==='function'?crypto.randomUUID():'dsh-remote-gateway-open-document'
    try{
      if(typeof bridge.openSettingsDocument==='function')bridge.openSettingsDocument()
      else bridge.settingsDocumentOpenPending=true
      return Promise.resolve({rpcId,result:{ok:true,value:{opened:true}}})
    }catch(error){
      return Promise.resolve({rpcId,result:{ok:false,error:{code:'internal',message:error instanceof Error?error.message:String(error),details:{}}}})
    }
  }
  Object.defineProperty(openDocument,'__dshRemoteGateway',{value:true})
  settings.openDocument=openDocument
}
const wrapRegistration=(registration)=>{
  if(!registration||registration.id!==${JSON.stringify(CONNECTION_ID)}||typeof registration.factory!=='function'||registration.factory.__dshRemoteGateway)return registration
  const originalFactory=registration.factory
  const factory=(require)=>{
    const exports=originalFactory(require)
    if(!exports||typeof exports.apply!=='function'||exports.apply.__dshRemoteGateway)return exports
    const originalApply=exports.apply
    const apply=function(ctx,...args){
      const hadOwnProvide=Object.prototype.hasOwnProperty.call(ctx,'provide')
      const originalProvide=ctx.provide
      const provide=function(name,value,...rest){
        if(name==='connection')patchConnection(value)
        return originalProvide.call(this,name,value,...rest)
      }
      ctx.provide=provide
      try{return originalApply.call(this,ctx,...args)}finally{
        if(hadOwnProvide)ctx.provide=originalProvide
        else delete ctx.provide
      }
    }
    Object.defineProperty(apply,'__dshRemoteGateway',{value:true})
    exports.apply=apply
    return exports
  }
  Object.defineProperty(factory,'__dshRemoteGateway',{value:true})
  return {...registration,factory}
}
const wrapLoader=(loader)=>{
  if(!loader||typeof loader.load!=='function'||loader.__dshRemoteGateway)return loader
  let targetLoad=loader.load
  const load=function(registration){return targetLoad.call(this,wrapRegistration(registration))}
  Object.defineProperty(loader,'load',{configurable:true,enumerable:true,get:()=>load,set:(value)=>{targetLoad=value}})
  Object.defineProperty(loader,'__dshRemoteGateway',{value:true})
  return loader
}
let moduleLoader=globalThis.__ModuleLoader__
if(moduleLoader!==undefined){
  wrapLoader(moduleLoader)
}else{
  Object.defineProperty(globalThis,'__ModuleLoader__',{configurable:true,get:()=>moduleLoader,set:(value)=>{moduleLoader=wrapLoader(value)}})
}
})()</script>`

/** 在 DSH 引导脚本之前安装局域网浏览器兼容层。 */
export function injectBrowserCompatibility(html: string): string {
  if (html.includes(COMPAT_MARKER)) return html
  const head = /<head(?:\s[^>]*)?>/i.exec(html)
  if (head?.index === undefined) return html
  const at = head.index + head[0].length
  return `${html.slice(0, at)}${BROWSER_COMPAT}${html.slice(at)}`
}
