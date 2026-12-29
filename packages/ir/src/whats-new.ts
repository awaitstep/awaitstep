import type { OrgPage, OrgSettingsPage } from './dashboard-pages.js'

export type ReleaseTag = 'new' | 'improved' | 'fixed'

/** Where a note's "learn more" goes, in the org What's new is open in. */
export interface ReleaseNoteLink {
  label: string
  page: OrgPage | { settings: OrgSettingsPage }
}

/** A screenshot beside a note, a file the web app serves from `/whats-new/`. */
export interface ReleaseNoteImage {
  file: string
  /** What the picture shows, for people who cannot see it. */
  alt: string
}

/**
 * How a note is laid out, so the changelog doesn't read as one template repeated.
 * Each note is one major feature or one critical fix:
 * - `launch`: a big screenshot and 2–4 highlights, for one of the month's biggest changes.
 * - `feature`: a paragraph and a link; a screenshot only when it shows what the text can't.
 * - `short`: one or two sentences, no picture; tagged improved or fixed.
 */
export type ReleaseKind = 'launch' | 'feature' | 'short'

/** One point of a launch; `lead` is its bold opening, e.g. "Passkeys." */
export interface ReleaseHighlight {
  lead?: string
  text: string
}

/** A release note as it is written, whoever reads it. */
export interface ReleaseNote {
  /** Never changes once shipped: what a person has seen is remembered by it. */
  id: string
  kind: ReleaseKind
  tag: ReleaseTag
  /** ISO time it shipped. */
  date: string
  title: string
  /** One plain paragraph: what changed, in a sentence or two. */
  body: string
  /** A launch's points, in order. */
  highlights?: ReleaseHighlight[]
  image?: ReleaseNoteImage
  /** Required on a launch or feature; a short note may go without. */
  link?: ReleaseNoteLink
}

/** One month of notes, as What's new and the changelog group them. */
export interface ReleaseMonth<T> {
  /** The month in UTC, `2026-12`. */
  month: string
  notes: T[]
}

const byNewest = (a: { date: string; id: string }, b: { date: string; id: string }): number =>
  Date.parse(b.date) - Date.parse(a.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * Notes grouped by the UTC month they shipped in, newest month first and
 * newest note first inside it (equal dates by id, compared as plain strings).
 */
export function releaseMonths<T extends { date: string; id: string }>(
  notes: readonly T[],
): ReleaseMonth<T>[] {
  const months: ReleaseMonth<T>[] = []
  for (const note of [...notes].sort(byNewest)) {
    const month = new Date(note.date).toISOString().slice(0, 7)
    const last = months.at(-1)
    if (last?.month === month) last.notes.push(note)
    else months.push({ month, notes: [note] })
  }
  return months
}

/** `2026-12` as "December 2026", the same for every reader whatever their zone. */
export function releaseMonthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00.000Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** A note as What's new shows it: no link when its page is switched off, `fresh` until it is seen. */
export type ReleaseItem = Omit<ReleaseNote, 'link'> & { link?: ReleaseNoteLink; fresh: boolean }

/** `GET /releases`: the notes newest first, and when the person last closed them (null: never). */
export interface ReleaseList {
  lastVisit: string | null
  releases: ReleaseItem[]
}

/** `GET /rail`: what the rail's markers show, and nothing behind them, and whether to show the Assistant's button. */
export interface RailMarkers {
  /** Unread notifications in the organization. */
  unread: number
  /** Whether a release note has not been seen. */
  whatsNew: boolean
  /** Whether the organization has the Assistant on, and the person somewhere to build with it, or no project yet. */
  assistant: boolean
}
