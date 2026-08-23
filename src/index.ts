/** Authenticated LAN reverse-proxy gateway for the DSH Web UI. */
import { ConfigSchema } from './config.ts'
import { injectBrowserCompatibility } from './browser-compat.ts'
import { RemoteGatewayController } from './controller.ts'
import type { GatewayHostContext } from './dsh-host.ts'
import type { Config as GatewayConfig } from './types.ts'
import { ROUTE_PREFIX } from './types.ts'

export type * from './types.ts'
export { ConfigSchema as Config }

/** Stable Cordis plugin name. */
export const name = 'dsh-remote-gateway'
/** The gateway cannot start before the loopback WebServer and Settings provider. */
export const inject = ['webServer', 'settings']

/** Mount the local management route and the independently listening gateway. */
export function apply(ctx: GatewayHostContext, config: GatewayConfig): void {
  if (ctx.webServer.host !== '127.0.0.1') {
    throw new Error('dsh-remote-gateway requires the native DSH WebServer to listen on 127.0.0.1')
  }
  const controller = new RemoteGatewayController(ctx, config)
  ctx.effect(
    () => ctx.webServer.tapIndex(injectBrowserCompatibility),
    'dsh-remote-gateway: insecure-context browser compatibility',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: (request, response) => controller.handleDirectAdmin(request, response),
    }),
    'dsh-remote-gateway: local management route',
  )
  ctx.effect(async () => {
    await controller.start()
    return async () => { await controller.dispose() }
  }, 'dsh-remote-gateway: external listener')
}
