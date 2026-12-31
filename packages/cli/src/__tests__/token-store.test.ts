import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readTokens, tokenFile, writeTokens } from '../token-store.js'

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'awaitstep-tokens-'))
})
afterEach(() => rm(home, { recursive: true, force: true }))

describe('token store', () => {
  it('keeps a sign-in per instance, in a file only its owner can read', async () => {
    const file = tokenFile(home, 'https://flows.example.com')
    const tokens = { clientId: 'c1', accessToken: 'a1', refreshToken: 'r1', expiresAt: 5 }
    await writeTokens(file, tokens)
    expect(await readTokens(file)).toEqual(tokens)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await readTokens(tokenFile(home, 'https://other.example.com'))).toBeNull()
  })

  it('keeps the file inside the config folder whatever the address', () => {
    expect(tokenFile(home, 'http://localhost:8080/x/../..')).toBe(
      join(home, 'awaitstep', 'http_localhost_3A8080.json'),
    )
  })

  it.each([
    ['http://flows.example.com', 'https://flows.example.com'],
    ['https://flows.example.com', 'https://flows.example.com:8443'],
    ['https://flows.example.com/a', 'https://flows.example.com/b'],
    ['https://flows.example.com:8443', 'https://flows.example.com/8443'],
  ])('never shares a sign-in between %s and %s', (one, other) => {
    expect(tokenFile(home, one)).not.toBe(tokenFile(home, other))
  })
})
