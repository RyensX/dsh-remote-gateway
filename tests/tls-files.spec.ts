import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readTlsMaterial } from '../src/tls-files.ts'

let temporaryDirectory: string

beforeEach(async () => {
  temporaryDirectory = await mkdtemp(join(tmpdir(), 'dsh-gateway-tls-'))
})

afterEach(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true })
})

function tlsConfig(certPath: string, keyPath: string) {
  return {
    enabled: true,
    listenAddress: '127.0.0.1',
    ipAllowlist: [],
    allowedHosts: [],
    authTtlMinutes: 180,
    tls: { enabled: true, certPath, keyPath },
  }
}

describe('TLS file loading', () => {
  it('rejects directories and other non-regular paths', async () => {
    const keyPath = join(temporaryDirectory, 'key.pem')
    await writeFile(keyPath, 'key')
    await expect(readTlsMaterial(tlsConfig(temporaryDirectory, keyPath)))
      .rejects.toMatchObject({ code: 'TLS_FILE_NOT_REGULAR' })
  })

  it('rejects files larger than the bounded PEM limit', async () => {
    const certPath = join(temporaryDirectory, 'cert.pem')
    const keyPath = join(temporaryDirectory, 'key.pem')
    await Promise.all([
      writeFile(certPath, Buffer.alloc(1024 * 1024 + 1)),
      writeFile(keyPath, 'key'),
    ])
    await expect(readTlsMaterial(tlsConfig(certPath, keyPath)))
      .rejects.toMatchObject({ code: 'TLS_FILE_SIZE_INVALID' })
  })
})
