import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ReleaseNote } from '@awaitstep/ir'
import { IMAGE_FILE, loadReleaseNotes } from './fragments.js'

// Build-time only.

/** The notes about the dashboard, beside the app they are written for. */
export const RELEASE_NOTES_DIR = fileURLToPath(
  new URL('../../../apps/web/release-notes', import.meta.url),
)
/** The notes' screenshots, served by the web app from `/whats-new/`. */
export const IMAGES_DIR = fileURLToPath(
  new URL('../../../apps/web/public/whats-new', import.meta.url),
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

/** The screenshots a note can name. */
export function imageFiles(dir: string = IMAGES_DIR): ReadonlySet<string> {
  return new Set(existsSync(dir) ? readdirSync(dir).filter((file) => IMAGE_FILE.test(file)) : [])
}

export function readReleaseNotes(dir: string, onInvalid?: (error: Error) => void): ReleaseNote[] {
  return loadReleaseNotes(fragmentFiles(dir), undefined, onInvalid, imageFiles())
}
