import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SettingsService } from '../src/dsh-host.ts'
import {
  RemoteSettingsDocument, RemoteSettingsDocumentError,
} from '../src/remote-settings-document.ts'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('remote settings document', () => {
  it('returns content without exposing the provider-owned host path', async () => {
    const { filename, editor } = await fixture('model:\n  enabled: true\n')
    const view = await editor.read()

    expect(view).toMatchObject({ content: 'model:\n  enabled: true\n', format: 'yaml' })
    expect(view.revision).toMatch(/^[a-f\d]{64}$/)
    expect(JSON.stringify(view)).not.toContain(filename)
  })

  it('validates and atomically saves the revision the browser actually read', async () => {
    const { filename, editor } = await fixture('model:\n  enabled: true\n')
    const before = await editor.read()
    const after = await editor.write('model:\n  enabled: false\n', before.revision)

    expect(await readFile(filename, 'utf8')).toBe(after.content)
    expect(after.revision).not.toBe(before.revision)
    expect((await stat(filename)).mode & 0o777).toBe(0o600)
  })

  it('refuses stale saves and invalid YAML without changing the file', async () => {
    const initial = 'model:\n  enabled: true\n'
    const { filename, editor } = await fixture(initial)
    const before = await editor.read()
    await writeFile(filename, 'model:\n  enabled: external\n', { mode: 0o600 })

    await expect(editor.write('model:\n  enabled: false\n', before.revision))
      .rejects.toMatchObject({ code: 'SETTINGS_DOCUMENT_CONFLICT', status: 409 })
    expect(await readFile(filename, 'utf8')).toContain('external')

    const current = await editor.read()
    await expect(editor.write('model: [\n', current.revision))
      .rejects.toMatchObject({ code: 'SETTINGS_DOCUMENT_INVALID', status: 400 })
    expect(await readFile(filename, 'utf8')).toContain('external')
  })

  it('requires a provider-owned YAML or JSON document', async () => {
    const settings = {
      prepareDocument: async () => undefined,
    } as unknown as SettingsService
    await expect(new RemoteSettingsDocument(settings).read())
      .rejects.toBeInstanceOf(RemoteSettingsDocumentError)
  })
})

async function fixture(content: string): Promise<{ filename: string; editor: RemoteSettingsDocument }> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-remote-settings-'))
  temporaryDirectories.push(directory)
  const filename = join(directory, 'settings.yaml')
  await writeFile(filename, content, { mode: 0o600 })
  const settings = {
    documentPath: filename,
    prepareDocument: async () => filename,
  } as unknown as SettingsService
  return { filename, editor: new RemoteSettingsDocument(settings) }
}
