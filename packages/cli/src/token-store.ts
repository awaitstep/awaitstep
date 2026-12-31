import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Tokens } from './sign-in.js'

/**
 * Where a sign-in is kept: one file per instance, in the person's own config
 * folder and readable by them alone. Never inside the project, so a token is
 * not committed with the workflows.
 */
export function tokenFile(configHome: string, instance: string): string {
  const { host } = new URL(instance)
  return join(configHome, 'awaitstep', `${host.replace(/[^a-z0-9.-]/gi, '_')}.json`)
}

export async function readTokens(file: string): Promise<Tokens | null> {
  try {
    const tokens = JSON.parse(await readFile(file, 'utf8')) as Partial<Tokens>
    return typeof tokens.accessToken === 'string' &&
      typeof tokens.clientId === 'string' &&
      typeof tokens.expiresAt === 'number'
      ? (tokens as Tokens)
      : null
  } catch {
    return null
  }
}

export async function writeTokens(file: string, tokens: Tokens): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  await writeFile(file, JSON.stringify(tokens, null, 2) + '\n', { mode: 0o600 })
  // An existing file keeps its old mode on write.
  await chmod(file, 0o600)
}

export const removeTokens = (file: string) => rm(file, { force: true })
