import { releaseMonths, type ReleaseNote } from '@awaitstep/ir'

/** How many notes What's new keeps; older months fall off the build. */
export const RELEASE_NOTES_LIMIT = 20
/** How many notes an instance shows for one month, app and self-host notes together. */
export const MAX_NOTES_PER_MONTH = 8
/** How many of a month's notes may be launches, the big-screenshot form, so the changelog doesn't repeat it. */
export const MAX_LAUNCHES_PER_MONTH = 2

const monthOf = (note: ReleaseNote): string => note.date.slice(0, 7)

/**
 * Several lists of notes as one: newest first, equal dates by id, and whole
 * months only, the newest that fit within `limit`. The newest month is kept
 * whole even when it alone is over the limit, so a month never shows cut in
 * half. `since` (`2026-11`) leaves out every note from an older month: a list
 * trimmed earlier at that month must not get an older month back, with only
 * the other lists' notes in it.
 */
export function newestReleaseNotes(
  lists: readonly (readonly ReleaseNote[])[],
  limit: number = RELEASE_NOTES_LIMIT,
  since: string | null = null,
): ReleaseNote[] {
  const notes = lists.flat().filter((note) => since === null || monthOf(note) >= since)
  const kept: ReleaseNote[] = []
  for (const { notes: month } of releaseMonths(notes)) {
    if (kept.length > 0 && kept.length + month.length > limit) break
    kept.push(...month)
  }
  return kept
}

/**
 * The oldest month `newestReleaseNotes` keeps from these lists together, or
 * null when it keeps every note. Trimming each list at this one month keeps
 * every month whole whichever of the lists are merged later.
 */
export function keptSince(
  lists: readonly (readonly ReleaseNote[])[],
  limit: number = RELEASE_NOTES_LIMIT,
): string | null {
  const kept = newestReleaseNotes(lists, limit)
  const last = kept.at(-1)
  return last && kept.length < lists.flat().length ? monthOf(last) : null
}

/**
 * What a build bundles from several folders of notes: each cut at the oldest
 * month they keep together within `limit`, and that month (null: nothing cut).
 * Merged later with `newestReleaseNotes(…, since)`, every month stays whole.
 */
export function bundleReleaseNotes(
  lists: readonly (readonly ReleaseNote[])[],
  limit: number = RELEASE_NOTES_LIMIT,
): { lists: ReleaseNote[][]; since: string | null } {
  const since = keptSince(lists, limit)
  return { lists: lists.map((list) => newestReleaseNotes([list], Infinity, since)), since }
}
