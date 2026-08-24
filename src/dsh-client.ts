import type { Context } from '@deepseek-ai/cordis'

interface ClientSlots {
  inject(
    name: ClientSlotName,
    callback: () => (() => void),
  ): void
  register(
    options: {
      name: ClientSlotName
      id?: string
      order?: number
      label?: () => string
      locale?: string
      inject?: () => Record<string, unknown>
    },
    component: unknown,
  ): () => void
}

type ClientSlotName =
  | 'settings.section'
  | 'settings.action'
  | 'sidebar.footer.action'
  | 'conversation.hero.workspace.directoryFlow'
  | 'sidebar.workspaces.directoryFlow'

interface ClientLocale {
  register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): () => void
  bind(namespace: string): (key: string) => string
}

interface ClientWorkspaces {
  pickDirectory(): Promise<string | null>
}

/** Minimal structural browser API used by this out-of-tree client module. */
export interface GatewayClientContext extends Context {
  slots: ClientSlots
  locale: ClientLocale
  workspaces: ClientWorkspaces
}
