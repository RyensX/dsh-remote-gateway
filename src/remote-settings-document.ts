import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import {
  lstat, mkdir, open, rename, rm, writeFile,
} from 'node:fs/promises'
import { dirname, extname } from 'node:path'
import { isMap, parseDocument } from 'yaml'
import type { SettingsService } from './dsh-host.ts'
import type { RemoteSettingsDocumentView } from './types.ts'

export const MAX_SETTINGS_DOCUMENT_BYTES = 1024 * 1024

const LOCK_WAIT_MS = 2_000
const LOCK_RETRY_INITIAL_MS = 20
const LOCK_RETRY_MAX_MS = 200

type SettingsDocumentFormat = RemoteSettingsDocumentView['format']

/** 远程配置文件编辑器对 HTTP 层暴露的稳定、无宿主机路径错误。 */
export class RemoteSettingsDocumentError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly params: Readonly<Record<string, string | number>> | undefined,
    message: string,
  ) {
    super(message)
    this.name = 'RemoteSettingsDocumentError'
  }
}

/**
 * 读取和原子替换 Settings provider 自己声明的配置文件。
 * 浏览器永远不能提交路径；文件目标始终由 provider 在宿主机侧解析。
 */
export class RemoteSettingsDocument {
  constructor(private readonly settings: SettingsService) {}

  async read(): Promise<RemoteSettingsDocumentView> {
    const filename = await this.prepareFilename()
    const content = await readBoundedUtf8File(filename)
    return {
      content,
      format: documentFormat(filename),
      revision: revisionOf(content),
    }
  }

  async write(content: string, expectedRevision: string): Promise<RemoteSettingsDocumentView> {
    const size = Buffer.byteLength(content)
    if (size > MAX_SETTINGS_DOCUMENT_BYTES) {
      throw new RemoteSettingsDocumentError(
        400,
        'SETTINGS_DOCUMENT_TOO_LARGE',
        { maxBytes: MAX_SETTINGS_DOCUMENT_BYTES },
        'The settings document is too large.',
      )
    }
    if (content.includes('\0')) {
      throw new RemoteSettingsDocumentError(
        400,
        'SETTINGS_DOCUMENT_INVALID_ENCODING',
        undefined,
        'The settings document must be UTF-8 text.',
      )
    }

    const filename = await this.prepareFilename()
    const format = documentFormat(filename)
    validateDocument(content, format)
    await withSettingsFileLock(filename, async () => {
      const current = await readBoundedUtf8File(filename)
      if (revisionOf(current) !== expectedRevision) {
        throw new RemoteSettingsDocumentError(
          409,
          'SETTINGS_DOCUMENT_CONFLICT',
          undefined,
          'The settings document changed elsewhere. Reload and try again.',
        )
      }
      await writeFileAtomic(filename, content)
    })
    return { content, format, revision: revisionOf(content) }
  }

  private async prepareFilename(): Promise<string> {
    let filename: string | undefined
    try {
      filename = await this.settings.prepareDocument()
    } catch {
      throw new RemoteSettingsDocumentError(
        500,
        'SETTINGS_DOCUMENT_UNAVAILABLE',
        undefined,
        'The settings document could not be prepared.',
      )
    }
    if (filename === undefined) {
      throw new RemoteSettingsDocumentError(
        404,
        'SETTINGS_DOCUMENT_UNAVAILABLE',
        undefined,
        'This settings provider does not expose a configuration file.',
      )
    }
    documentFormat(filename)
    return filename
  }
}

function documentFormat(filename: string): SettingsDocumentFormat {
  const extension = extname(filename).toLowerCase()
  if (extension === '.yaml' || extension === '.yml') return 'yaml'
  if (extension === '.json') return 'json'
  throw new RemoteSettingsDocumentError(
    400,
    'SETTINGS_DOCUMENT_FORMAT_UNSUPPORTED',
    undefined,
    'Only YAML and JSON settings documents can be edited remotely.',
  )
}

function validateDocument(content: string, format: SettingsDocumentFormat): void {
  if (format === 'json') {
    let root: unknown
    try {
      root = content.trim() === '' ? {} : JSON.parse(content)
    } catch {
      throw invalidDocument('JSON')
    }
    if (!isRecord(root)) throw invalidDocument('JSON')
    return
  }

  const document = parseDocument(content, { prettyErrors: true })
  const first = document.errors[0]
  if (first !== undefined) {
    const at = first.linePos?.[0]
    throw new RemoteSettingsDocumentError(
      400,
      'SETTINGS_DOCUMENT_INVALID',
      at === undefined ? { format: 'YAML' } : { format: 'YAML', line: at.line, column: at.col },
      'The YAML settings document is invalid.',
    )
  }
  if (document.contents !== null && !isMap(document.contents)) throw invalidDocument('YAML')
}

function invalidDocument(format: 'YAML' | 'JSON'): RemoteSettingsDocumentError {
  return new RemoteSettingsDocumentError(
    400,
    'SETTINGS_DOCUMENT_INVALID',
    { format },
    `The ${format} settings document must contain a map at its root.`,
  )
}

async function readBoundedUtf8File(filename: string): Promise<string> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(filename, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch {
    throw documentUnreadable()
  }
  try {
    const metadata = await handle.stat()
    if (!metadata.isFile()) throw documentUnreadable()
    if (metadata.size > MAX_SETTINGS_DOCUMENT_BYTES) {
      throw new RemoteSettingsDocumentError(
        400,
        'SETTINGS_DOCUMENT_TOO_LARGE',
        { maxBytes: MAX_SETTINGS_DOCUMENT_BYTES },
        'The settings document is too large.',
      )
    }
    const bytes = Buffer.allocUnsafe(metadata.size)
    let offset = 0
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (result.bytesRead === 0) break
      offset += result.bytesRead
    }
    if (offset !== bytes.length) throw documentUnreadable()
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new RemoteSettingsDocumentError(
        400,
        'SETTINGS_DOCUMENT_INVALID_ENCODING',
        undefined,
        'The settings document must be UTF-8 text.',
      )
    }
  } finally {
    await handle.close()
  }
}

function documentUnreadable(): RemoteSettingsDocumentError {
  return new RemoteSettingsDocumentError(
    400,
    'SETTINGS_DOCUMENT_UNREADABLE',
    undefined,
    'The settings document could not be read.',
  )
}

function revisionOf(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

/** 与 DSH settings-file 使用同名锁协议，避免两个写入方互相覆盖。 */
async function withSettingsFileLock<T>(filename: string, operation: () => Promise<T>): Promise<T> {
  const lockPath = `${filename}.lock`
  const deadline = Date.now() + LOCK_WAIT_MS
  let delay = LOCK_RETRY_INITIAL_MS
  for (;;) {
    try {
      await writeFile(lockPath, `${process.pid}\n`, { mode: 0o600, flag: 'wx' })
      break
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST' && (code !== 'EPERM' || !await exists(lockPath))) throw error
    }
    if (Date.now() >= deadline) {
      throw new RemoteSettingsDocumentError(
        409,
        'SETTINGS_DOCUMENT_BUSY',
        undefined,
        'The settings document is currently being written. Try again.',
      )
    }
    await new Promise(resolve => setTimeout(resolve, delay))
    delay = Math.min(delay * 2, LOCK_RETRY_MAX_MS)
  }
  try {
    return await operation()
  } finally {
    await rm(lockPath, { force: true })
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

async function writeFileAtomic(filename: string, content: string): Promise<void> {
  await mkdir(dirname(filename), { recursive: true, mode: 0o700 })
  const temporary = `${filename}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: 'wx' })
    await rename(temporary, filename)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
