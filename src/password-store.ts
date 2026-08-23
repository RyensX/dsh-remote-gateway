import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { GatewayValidationError } from './locale.ts'

const SCRYPT_N = 2 ** 15
const SCRYPT_R = 8
const SCRYPT_P = 3
const SCRYPT_MAXMEM = 64 * 1024 * 1024
const SALT_BYTES = 16
const DIGEST_BYTES = 32
const PREFIX = 'scrypt$v=1$N=32768,r=8,p=3'

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, DIGEST_BYTES, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: SCRYPT_MAXMEM,
    }, (error, key) => {
      if (error !== null) reject(error)
      else resolve(key)
    })
  })
}

/** Enforce a passphrase-sized password without character-composition rules. */
export function validatePassword(password: string): void {
  const bytes = Buffer.byteLength(password, 'utf8')
  if ([...password].length < 15) {
    throw new GatewayValidationError('PASSWORD_TOO_SHORT', 'The password must contain at least 15 characters.')
  }
  if (bytes > 1024) {
    throw new GatewayValidationError('PASSWORD_TOO_LONG', 'The password must not exceed 1024 UTF-8 bytes.')
  }
}

/** Produce the versioned Settings value; plaintext is never retained. */
export async function hashPassword(password: string): Promise<string> {
  validatePassword(password)
  const salt = randomBytes(SALT_BYTES)
  const digest = await derive(password, salt)
  return `${PREFIX}$${salt.toString('base64url')}$${digest.toString('base64url')}`
}

/** Verify one candidate and reject malformed or unsupported stored formats. */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  // Reject oversized candidates before they occupy a costly scrypt worker.
  if (Buffer.byteLength(password, 'utf8') > 1024) return false
  const parts = encoded.split('$')
  if (parts.length !== 5 || parts.slice(0, 3).join('$') !== PREFIX) return false
  let salt: Buffer
  let expected: Buffer
  try {
    salt = Buffer.from(parts[3] ?? '', 'base64url')
    expected = Buffer.from(parts[4] ?? '', 'base64url')
  } catch {
    return false
  }
  if (salt.length !== SALT_BYTES || expected.length !== DIGEST_BYTES) return false
  const actual = await derive(password, salt)
  return timingSafeEqual(actual, expected)
}
