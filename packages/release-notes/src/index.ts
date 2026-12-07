import type { ReleaseNote } from '@awaitstep/ir'

export { newestReleaseNotes, RELEASE_NOTES_LIMIT } from './newest.js'
export { loadReleaseNotes, MAX_SHORT_LENGTH, parseFragment } from './fragments.js'
export { MAX_HIGHLIGHTS, MAX_SECTION_ITEMS } from './body.js'
export { checkReleaseNote } from './check-note.js'

/**
 * What's new: hand-written for people using the dashboard, not the commit
 * log, one fragment per note in `apps/web/release-notes/` (see
 * `_template.md.example`), written in the pull request that ships it. The
 * newest `RELEASE_NOTES_LIMIT`, newest first: an instance shows the notes of
 * the version it runs.
 */
export const RELEASE_NOTES: readonly ReleaseNote[] = __CORE_NOTES__
