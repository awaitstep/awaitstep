import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { devAuthSecret } from '../entry/dev-auth-secret.js'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dev-auth-secret-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('devAuthSecret', () => {
  it('uses BETTER_AUTH_SECRET when .env sets one, and writes no file', async () => {
    const file = join(dir, '.dev-auth-secret')
    expect(await devAuthSecret('from-env', file)).toBe('from-env')
    expect(await readdir(dir)).toEqual([])
  })

  it.each(['', '   '])('treats a blank BETTER_AUTH_SECRET (%j) as unset', async (blank) => {
    const file = join(dir, '.dev-auth-secret')
    expect(await devAuthSecret(blank, file)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('makes a secret on first start and gives the same one after a restart', async () => {
    const file = join(dir, '.dev-auth-secret')
    const first = await devAuthSecret(undefined, file)
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(await devAuthSecret(undefined, file)).toBe(first)
    expect((await readFile(file, 'utf8')).trim()).toBe(first)
  })

  it('keeps the file readable by its owner only', async () => {
    const file = join(dir, '.dev-auth-secret')
    await devAuthSecret(undefined, file)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it('agrees on one secret when two starts race', async () => {
    const file = join(dir, '.dev-auth-secret')
    const secrets = await Promise.all(
      Array.from({ length: 8 }, () => devAuthSecret(undefined, file)),
    )
    expect(new Set(secrets).size).toBe(1)
    expect(await readdir(dir)).toEqual(['.dev-auth-secret'])
  })

  it('refuses an empty file rather than signing with nothing', async () => {
    const file = join(dir, '.dev-auth-secret')
    await writeFile(file, '\n')
    await expect(devAuthSecret(undefined, file)).rejects.toThrow(/empty/)
  })
})
