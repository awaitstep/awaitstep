import type { ReleaseNote } from '@awaitstep/ir'

export {
  bundleReleaseNotes,
  keptSince,
  MAX_LAUNCHES_PER_MONTH,
  MAX_NOTES_PER_MONTH,
  newestReleaseNotes,
  RELEASE_NOTES_LIMIT,
} from './newest.js'
export {
  checkTagAndPicture,
  loadReleaseNotes,
  MAX_SHORT_LENGTH,
  parseFragment,
  readInstant,
} from './fragments.js'
export { MAX_HIGHLIGHTS } from './body.js'
export { checkReleaseNote, checkReleaseNotes } from './check-note.js'

/**
 * What's new: hand-written for people using the dashboard, not the commit
 * log, one fragment per note in `apps/web/release-notes/` (see
 * `_template.md.example`), written in the pull request that ships it. The
 * newest whole months within `RELEASE_NOTES_LIMIT`, newest first: an instance
 * shows the notes of the version it runs.
 */
export const RELEASE_NOTES: readonly ReleaseNote[] = __CORE_NOTES__

/**
 * The month the bundled notes were cut at (`2026-11`), or null when none was
 * cut. Pass it to `newestReleaseNotes` when merging other notes in, so an
 * older month never comes back with only theirs.
 */
export const RELEASE_NOTES_SINCE: string | null = __NOTES_SINCE__
