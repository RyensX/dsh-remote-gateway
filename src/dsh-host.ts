import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type z from '@deepseek-ai/schemastery'

export type SettingsNamespace = string & { readonly __settingsNamespace: unique symbol }

export type SettingsPathOp =
  | { op: 'set'; path: readonly string[]; value: unknown }
  | { op: 'unset'; path: readonly string[] }

export interface SettingsScope<T> {
  get(): T
  watch(callback: (next: T, previous: T) => void | Promise<void>): () => void
  update(patch: object): Promise<void>
}

interface SettingsDescriptor {
  ns: SettingsNamespace
  revision: number
  value: unknown
}

export interface SettingsService {
  readonly documentPath?: string
  prepareDocument(): Promise<string | undefined>
  register<T>(
    namespace: SettingsNamespace,
    schema: z<T>,
    options?: {
      base?: Partial<T>
      applies?: 'live' | 'restart'
      validate?: (value: T) => void
    },
  ): SettingsScope<T>
  describe(options?: { redactSecrets?: boolean }): SettingsDescriptor[]
  get(namespace: SettingsNamespace): unknown
  mutate(namespace: SettingsNamespace, operations: readonly SettingsPathOp[], expectedRevision?: number): Promise<void>
}

interface WebServerService {
  readonly host: '127.0.0.1' | '0.0.0.0'
  readonly port: number
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>
  }): () => void
  tapIndex(transform: (html: string) => string): () => void
}

/** Minimal structural host API used by this out-of-tree plugin. */
export interface GatewayHostContext extends Context {
  settings: SettingsService
  webServer: WebServerService
}
