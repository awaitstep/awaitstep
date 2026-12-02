import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ReleaseNote } from '@awaitstep/ir'
import { loadReleaseNotes } from './fragments.js'

// Build-time only.

/** The notes about the dashboard, beside the app they are written for. */
export const RELEASE_NOTES_DIR = fileURLToPath(
  new URL('../../../apps/web/release-notes', import.meta.url),
)
/** The notes about a self-hosted install's own features. */
export const SELF_HOST_NOTES_DIR = join(RELEASE_NOTES_DIR, 'self-host')

/** The fragment files straight under `dir`, by file name. */
export function fragmentFiles(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir)
      .filter((file) => file.endsWith('.md'))
      .map((file) => [file, readFileSync(join(dir, file), 'utf8')]),
  )
}

export function readReleaseNotes(dir: string, onInvalid?: (error: Error) => void): ReleaseNote[] {
  return loadReleaseNotes(fragmentFiles(dir), undefined, onInvalid)
}
