import type { Context } from '@deepseek-ai/cordis'

interface ClientSlots {
  inject(
    name: 'settings.section' | 'sidebar.footer.action',
    callback: () => (() => void),
  ): void
  register(
    options: {
      name: 'settings.section' | 'sidebar.footer.action'
      id: string
      order?: number
      label?: () => string
      locale?: string
      inject?: () => Record<string, unknown>
    },
    component: unknown,
  ): () => void
}

interface ClientLocale {
  register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): () => void
  bind(namespace: string): (key: string) => string
}

/** Minimal structural browser API used by this out-of-tree client module. */
export interface GatewayClientContext extends Context {
  slots: ClientSlots
  locale: ClientLocale
}
