import { mkdir, opendir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, posix, resolve, win32 } from 'node:path'
import type { RemoteDirectoryEntry, RemoteDirectoryListing } from './types.ts'

const DEFAULT_MAX_ENTRIES = 1_000

interface DirectoryCandidate {
  name: string
  directory: boolean
  symbolicLink: boolean
}

/** 远程目录浏览器对 HTTP 层暴露的稳定错误。 */
export class RemoteDirectoryBrowserError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly params: Readonly<Record<string, string>>,
    message: string,
  ) {
    super(message)
    this.name = 'RemoteDirectoryBrowserError'
  }
}

/**
 * 仅供已认证远程客户端使用的网关目录浏览后端。
 * 它不会替换本机客户端继续使用的原生选择器。
 */
export class RemoteDirectoryBrowser {
  constructor(private readonly maxEntries = DEFAULT_MAX_ENTRIES) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError('maxEntries must be a positive integer')
    }
  }

  async list(path?: string): Promise<RemoteDirectoryListing> {
    const home = homedir()
    if (path !== undefined && !fullyQualified(path)) {
      throw new RemoteDirectoryBrowserError(
        400,
        'DIRECTORY_PATH_INVALID',
        { path },
        `Cannot browse "${path}": the path must be absolute.`,
      )
    }
    const target = resolve(path ?? home)
    const candidates: DirectoryCandidate[] = []
    let truncated = false
    try {
      const directory = await opendir(target)
      for await (const entry of directory) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
        const candidate = {
          name: entry.name,
          directory: entry.isDirectory(),
          symbolicLink: entry.isSymbolicLink(),
        }
        if (boundedInsert(candidates, candidate, this.maxEntries + 1)) truncated = true
      }
    } catch (error: unknown) {
      throw new RemoteDirectoryBrowserError(
        400,
        'DIRECTORY_UNREADABLE',
        { path: target },
        `Cannot browse "${target}": ${messageOf(error)}`,
      )
    }

    const entries: RemoteDirectoryEntry[] = []
    for (const candidate of candidates) {
      if (!candidate.directory && candidate.symbolicLink) {
        try {
          if (!(await stat(join(target, candidate.name))).isDirectory()) continue
        } catch {
          // 损坏或循环的符号链接不是浏览器可以进入的文件夹。
          continue
        }
      }
      if (entries.length === this.maxEntries) {
        truncated = true
        break
      }
      entries.push({
        name: candidate.name,
        path: join(target, candidate.name),
        hidden: candidate.name.startsWith('.'),
      })
    }

    return {
      path: target,
      home,
      crumbs: ancestryCrumbs(target),
      entries,
      truncated,
    }
  }

  async createDirectory(path: string, name: string): Promise<string> {
    if (!fullyQualified(path)) {
      throw new RemoteDirectoryBrowserError(
        400,
        'DIRECTORY_PATH_INVALID',
        { path },
        `Cannot create a folder under "${path}": the path must be absolute.`,
      )
    }
    const parent = resolve(path)
    if (name.trim() === '' || name === '.' || name === '..' || /[/\\]/.test(name)) {
      throw new RemoteDirectoryBrowserError(
        400,
        'DIRECTORY_NAME_INVALID',
        { name },
        `"${name}" is not a valid folder name.`,
      )
    }
    const target = join(parent, name)
    try {
      // 所选父目录必须已经存在，不自动补建缺失的上级目录。
      await mkdir(target)
      return target
    } catch (error: unknown) {
      if (errorCode(error) === 'EEXIST') {
        throw new RemoteDirectoryBrowserError(
          409,
          'DIRECTORY_ALREADY_EXISTS',
          { path: target },
          `A file or folder already exists at "${target}".`,
        )
      }
      throw new RemoteDirectoryBrowserError(
        400,
        'DIRECTORY_CREATE_FAILED',
        { path: target },
        `Cannot create "${target}": ${messageOf(error)}`,
      )
    }
  }
}

/** 禁止把接口路径相对于 DSH 进程或 Windows 当前驱动器解析。 */
export function fullyQualified(path: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32'
    ? win32.isAbsolute(path) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/.test(path)
    : posix.isAbsolute(path)
}

function ancestryCrumbs(target: string): RemoteDirectoryEntry[] {
  const crumbs: RemoteDirectoryEntry[] = []
  let current = target
  for (;;) {
    const parent = dirname(current)
    crumbs.unshift({
      name: parent === current ? current : basename(current),
      path: current,
      hidden: false,
    })
    if (parent === current) return crumbs
    current = parent
  }
}

/** 在有界内存中仅保留按名称排序后的前 `limit` 项。 */
function boundedInsert(
  rows: DirectoryCandidate[],
  candidate: DirectoryCandidate,
  limit: number,
): boolean {
  const tail = rows[rows.length - 1]
  if (rows.length === limit && tail !== undefined && candidate.name.localeCompare(tail.name) >= 0) return true
  let low = 0
  let high = rows.length
  while (low < high) {
    const middle = (low + high) >>> 1
    const row = rows[middle]
    if (row !== undefined && candidate.name.localeCompare(row.name) < 0) high = middle
    else low = middle + 1
  }
  rows.splice(low, 0, candidate)
  if (rows.length <= limit) return false
  rows.pop()
  return true
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
