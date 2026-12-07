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

/** A release note as it is written, whoever reads it. */
export interface ReleaseNote {
  /** Never changes once shipped: what a person has seen is remembered by it. */
  id: string
  tag: ReleaseTag
  /** ISO time it shipped. */
  date: string
  title: string
  /** One plain paragraph: what changed, in a sentence or two. */
  body: string
  /** Short points under the body, in order. */
  highlights?: string[]
  image?: ReleaseNoteImage
  link: ReleaseNoteLink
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
