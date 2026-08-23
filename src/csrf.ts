import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const TOKEN_CONTEXT = 'dsh-remote-gateway:csrf:v1\0'

/** Issues unguessable CSRF tokens bound to the client, public origin, and current session. */
export class CsrfTokenManager {
  private readonly secret = randomBytes(32)

  issue(ip: string, origin: string, sessionDigest?: string): string {
    return createHmac('sha256', this.secret)
      .update(TOKEN_CONTEXT)
      .update(ip)
      .update('\0')
      .update(origin)
      .update('\0')
      .update(sessionDigest ?? 'anonymous')
      .digest('base64url')
  }

  verify(ip: string, origin: string, sessionDigest: string | undefined, candidate: string | undefined): boolean {
    if (candidate === undefined) return false
    const expected = Buffer.from(this.issue(ip, origin, sessionDigest))
    const actual = Buffer.from(candidate)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  }
}
