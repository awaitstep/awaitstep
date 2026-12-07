/**
 * The changelog page's data: every release note the dashboard's "What's new" is written from
 * (`apps/web/release-notes/*.md`), newest first. The site shows all of them; the dashboard bundles
 * only the newest 20. The front matter is the format `_template.md.example` there describes.
 */
import type { ImageMetadata } from 'astro'
import type { ReleaseNote, ReleaseTag } from '@awaitstep/ir'
import { parseFragment } from '@awaitstep/release-notes'
import { RELEASES_URL } from './site'

type ChangeTag = ReleaseTag

/** A note as the site shows it: its screenshot, if it has one, ready for `<Image>`. */
interface Change extends Omit<ReleaseNote, 'image' | 'link'> {
  picture?: { src: ImageMetadata; alt: string }
}

interface ChangeMonth {
  /** `2026-11`, for a stable id. */
  key: string
  /** `November 2026`. */
  label: string
  changes: Change[]
}

/** The screenshots the dashboard serves from `/whats-new/`, by file name. */
const PICTURES: Record<string, ImageMetadata> = Object.fromEntries(
  Object.entries(
    import.meta.glob<ImageMetadata>('../../../web/public/whats-new/*.webp', {
      import: 'default',
      eager: true,
    }),
  ).map(([path, image]) => [path.split('/').at(-1)!, image]),
)

/**
 * One fragment, read by the dashboard's own parser, so a note the dashboard accepts is the note
 * the site shows. A bad fragment fails the build here as it does there.
 */
function toChange(id: string, source: string): Change {
  const { image, tag, date, title, body, highlights } = parseFragment(
    id,
    source,
    new Set(Object.keys(PICTURES)),
  )
  const picture = image && { src: PICTURES[image.file]!, alt: image.alt }
  return {
    id,
    tag,
    date,
    title,
    body,
    ...(highlights && { highlights }),
    ...(picture && { picture }),
  }
}

/** Notes newest first (same instant: by id, as the dashboard sorts them), grouped by month. */
export function groupByMonth(changes: readonly Change[]): ChangeMonth[] {
  const sorted = [...changes].sort(
    (a, b) => Date.parse(b.date) - Date.parse(a.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  const months = new Map<string, ChangeMonth>()
  for (const change of sorted) {
    const key = change.date.slice(0, 7)
    let month = months.get(key)
    if (!month) {
      const label = new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
      month = { key, label, changes: [] }
      months.set(key, month)
    }
    month.changes.push(change)
  }
  return [...months.values()]
}

/** Reads the fragments a raw glob returns (`{ '<path>/<id>.md': source }`). */
function loadChanges(files: Record<string, string>): Change[] {
  return Object.entries(files).map(([path, source]) =>
    toChange(path.split('/').at(-1)!.replace(/\.md$/, ''), source),
  )
}

export const TAG_LABELS: Record<ChangeTag, string> = {
  new: 'New',
  improved: 'Improved',
  fixed: 'Fixed',
}

export const CHANGELOG_PAGE = {
  title: 'Changelog | AwaitStep',
  description: 'What’s new in AwaitStep: new features, improvements and fixes, newest first.',
  heading: 'Changelog',
  line: 'What changed for people building with AwaitStep, newest first.',
  releasesLabel: 'Versions and full notes on GitHub',
  releasesUrl: RELEASES_URL,
}

/** Every release note, newest first. */
export const CHANGES: readonly Change[] = loadChanges(
  import.meta.glob<string>('../../../web/release-notes/*.md', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
