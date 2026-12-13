import { randomBytes } from 'node:crypto'
import { link, readFile, rm, writeFile } from 'node:fs/promises'

/**
 * The auth secret `pnpm dev` signs with: `stated` (`BETTER_AUTH_SECRET`) when
 * it has one, else the one kept in `file`, made and written there on first
 * start. A fresh one on every start would sign everyone out each time
 * `tsx watch` restarts the API. A blank `stated` counts as none: an empty
 * secret would sign with Better Auth's built-in default.
 */
export async function devAuthSecret(stated: string | undefined, file: string): Promise<string> {
  if (stated?.trim()) return stated
  const stored = await readSecret(file)
  if (stored) return stored
  const made = randomBytes(32).toString('hex')
  // Written whole under a private name, then linked into place: `link` fails
  // when the file exists, so two starts racing keep whichever linked first,
  // and neither ever reads a half-written file.
  const draft = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  await writeFile(draft, `${made}\n`, { mode: 0o600 })
  try {
    await link(draft, file)
    return made
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const winner = await readSecret(file)
    if (!winner) {
      throw new Error(`${file} is empty: delete it to make a new dev secret`, { cause: error })
    }
    return winner
  } finally {
    await rm(draft, { force: true })
  }
}

async function readSecret(file: string): Promise<string | null> {
  try {
    return (await readFile(file, 'utf8')).trim() || null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
