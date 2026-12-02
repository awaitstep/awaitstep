import type { ReleaseNote } from '@awaitstep/ir'

/** How many notes What's new keeps; older ones fall off the build. */
export const RELEASE_NOTES_LIMIT = 20

/** Several lists of notes as one: newest first, equal dates by id, the newest `limit`. */
export function newestReleaseNotes(
  lists: readonly (readonly ReleaseNote[])[],
  limit: number = RELEASE_NOTES_LIMIT,
): ReleaseNote[] {
  return lists
    .flat()
    .sort(
      (a, b) => Date.parse(b.date) - Date.parse(a.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, limit)
}
