import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { GatewayValidationError } from './locale.ts'
import type { ResolvedGatewayConfig } from './types.ts'

const MAX_TLS_FILE_BYTES = 1024 * 1024

/** Read a bounded regular file, rejecting devices and pipes before they can exhaust or block the process. */
async function readTlsFile(path: string, kind: 'certificate' | 'private key'): Promise<Buffer> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch {
    throw new GatewayValidationError(
      'TLS_FILE_UNREADABLE',
      `The HTTPS ${kind} file could not be opened.`,
      { kind },
    )
  }
  try {
    const metadata = await handle.stat()
    if (!metadata.isFile()) {
      throw new GatewayValidationError(
        'TLS_FILE_NOT_REGULAR',
        `The HTTPS ${kind} path must refer to a regular file.`,
        { kind },
      )
    }
    if (metadata.size <= 0 || metadata.size > MAX_TLS_FILE_BYTES) {
      throw new GatewayValidationError(
        'TLS_FILE_SIZE_INVALID',
        `The HTTPS ${kind} file must be between 1 byte and 1 MiB.`,
        { kind },
      )
    }

    const value = Buffer.allocUnsafe(metadata.size)
    let offset = 0
    while (offset < value.length) {
      const { bytesRead } = await handle.read(value, offset, value.length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset !== value.length) {
      throw new GatewayValidationError(
        'TLS_FILE_READ_INCOMPLETE',
        `The HTTPS ${kind} file changed while it was being read.`,
        { kind },
      )
    }
    return value
  } finally {
    await handle.close()
  }
}

export async function readTlsMaterial(
  config: ResolvedGatewayConfig,
): Promise<{ cert: Buffer; key: Buffer }> {
  if (!config.tls.enabled || config.tls.certPath === undefined || config.tls.keyPath === undefined) {
    throw new GatewayValidationError('TLS_PATHS_REQUIRED', 'HTTPS certificate and private-key paths are required.')
  }
  const [cert, key] = await Promise.all([
    readTlsFile(config.tls.certPath, 'certificate'),
    readTlsFile(config.tls.keyPath, 'private key'),
  ])
  return { cert, key }
}
