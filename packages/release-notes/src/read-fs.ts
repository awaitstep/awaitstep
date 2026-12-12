import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ReleaseNote } from '@awaitstep/ir'
import { IMAGE_FILE, loadReleaseNotes } from './fragments.js'
import { bundleReleaseNotes } from './newest.js'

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

/** What the build bundles: both folders cut at one month, and that month (null: nothing cut). */
export interface BundledNotes {
  core: ReleaseNote[]
  selfHost: ReleaseNote[]
  since: string | null
}

/**
 * The app and self-host notes, each cut at the oldest month the two keep
 * together within the limit, so an instance merging them (and an extension's
 * notes) at startup never shows part of a month.
 */
export function bundledReleaseNotes(onInvalid?: (error: Error) => void): BundledNotes {
  const read = (dir: string) =>
    loadReleaseNotes(fragmentFiles(dir), Infinity, onInvalid, imageFiles())
  const { lists, since } = bundleReleaseNotes([read(RELEASE_NOTES_DIR), read(SELF_HOST_NOTES_DIR)])
  return { core: lists[0]!, selfHost: lists[1]!, since }
}
