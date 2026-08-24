import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  fullyQualified, RemoteDirectoryBrowser, RemoteDirectoryBrowserError,
} from '../src/remote-directory-browser.ts'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function fixture(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'dsh-remote-picker-'))
  temporaryDirectories.push(path)
  return path
}

describe('remote directory browser', () => {
  it('lists only enterable folders in stable sort order and marks hidden rows', async () => {
    const root = await fixture()
    await mkdir(join(root, 'zeta'))
    await mkdir(join(root, '.hidden'))
    await mkdir(join(root, 'alpha'))
    await writeFile(join(root, 'plain.txt'), 'not a directory')
    await symlink(join(root, 'alpha'), join(root, 'linked'))

    const listing = await new RemoteDirectoryBrowser().list(root)

    expect(listing.path).toBe(root)
    expect(listing.entries.map(entry => entry.name)).toEqual(['.hidden', 'alpha', 'linked', 'zeta'])
    expect(listing.entries[0]?.hidden).toBe(true)
    expect(listing.entries.slice(1).every(entry => !entry.hidden)).toBe(true)
    expect(listing.crumbs.at(-1)).toMatchObject({ path: root })
    expect(listing.truncated).toBe(false)
  })

  it('bounds large levels and returns the alphabetically first rows', async () => {
    const root = await fixture()
    await Promise.all(['zulu', 'beta', 'alpha', 'gamma'].map(name => mkdir(join(root, name))))

    const listing = await new RemoteDirectoryBrowser(2).list(root)

    expect(listing.entries.map(entry => entry.name)).toEqual(['alpha', 'beta'])
    expect(listing.truncated).toBe(true)
  })

  it('creates one direct child and reports a stable conflict', async () => {
    const root = await fixture()
    const browser = new RemoteDirectoryBrowser()

    await expect(browser.createDirectory(root, 'project')).resolves.toBe(join(root, 'project'))
    await expect(browser.createDirectory(root, 'project')).rejects.toMatchObject({
      status: 409,
      code: 'DIRECTORY_ALREADY_EXISTS',
    })
  })

  it('rejects relative paths and multi-segment folder names', async () => {
    const root = await fixture()
    const browser = new RemoteDirectoryBrowser()

    await expect(browser.list('relative')).rejects.toMatchObject({ code: 'DIRECTORY_PATH_INVALID' })
    await expect(browser.createDirectory(root, '../escape')).rejects.toMatchObject({ code: 'DIRECTORY_NAME_INVALID' })
    await expect(browser.createDirectory(root, 'nested/folder')).rejects.toBeInstanceOf(RemoteDirectoryBrowserError)
  })
})

describe('fully qualified directory paths', () => {
  it('does not let Windows rooted drive-less paths depend on process state', () => {
    expect(fullyQualified('C:\\Users\\owner', 'win32')).toBe(true)
    expect(fullyQualified('\\\\server\\share\\folder', 'win32')).toBe(true)
    expect(fullyQualified('\\folder', 'win32')).toBe(false)
    expect(fullyQualified('C:folder', 'win32')).toBe(false)
  })
})
