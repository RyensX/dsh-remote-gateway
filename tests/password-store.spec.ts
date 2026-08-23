import { describe, expect, it } from 'vitest'
import { hashPassword, validatePassword, verifyPassword } from '../src/password-store.ts'

describe('password storage', () => {
  it('hashes with a random salt and verifies without storing plaintext', async () => {
    const password = '这是一个足够长的网关密码 passphrase'
    const first = await hashPassword(password)
    const second = await hashPassword(password)
    expect(first).toMatch(/^scrypt\$v=1\$N=32768,r=8,p=3\$/)
    expect(first).not.toContain(password)
    expect(second).not.toBe(first)
    await expect(verifyPassword(password, first)).resolves.toBe(true)
    await expect(verifyPassword('错误但同样足够长的密码 password', first)).resolves.toBe(false)
  })

  it('rejects weak, oversized, and malformed values', async () => {
    expect(() => validatePassword('too short')).toThrow('15')
    expect(() => validatePassword('长'.repeat(400))).toThrow('1024')
    await expect(verifyPassword('anything', 'not-a-hash')).resolves.toBe(false)
  })
})

