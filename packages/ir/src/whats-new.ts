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
 * How a note is laid out, so the changelog doesn't read as one template repeated:
 * - `launch`: a big screenshot and highlights, for a major new capability.
 * - `feature`: a paragraph and a link, with a screenshot if it helps.
 * - `short`: one or two sentences, no picture.
 * - `fixes`: lists of improvements and fixes, no picture.
 */
export type ReleaseKind = 'launch' | 'feature' | 'short' | 'fixes'

/** One point of a launch; `lead` is its bold opening, e.g. "Passkeys." */
export interface ReleaseHighlight {
  lead?: string
  text: string
}

/** One list of a `fixes` note. */
export interface ReleaseSection {
  heading: 'Improvements' | 'Fixes'
  items: string[]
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
  /** A `fixes` note's lists, in order. */
  sections?: ReleaseSection[]
  image?: ReleaseNoteImage
  /** Required on a launch or feature; a short or fixes note may go without. */
  link?: ReleaseNoteLink
}

/** A note as What's new shows it: no link when its page is switched off, `fresh` until it is seen. */
export type ReleaseItem = Omit<ReleaseNote, 'link'> & { link?: ReleaseNoteLink; fresh: boolean }

/** `GET /releases`: the notes newest first, and when the person last closed them (null: never). */
export interface ReleaseList {
  lastVisit: string | null
  releases: ReleaseItem[]
}

/** `GET /rail`: what the rail's two markers show, and nothing behind them. */
export interface RailMarkers {
  /** Unread notifications in the organization. */
  unread: number
  /** Whether a release note has not been seen. */
  whatsNew: boolean
}
