/**
 * The changelog page's data: every release note the dashboard's "What's new" is written from
 * (`apps/web/release-notes/*.md`), grouped by month, newest first. The site shows all of them; the
 * dashboard bundles only the newest whole months within 20 notes. The front matter is the format `_template.md.example` there describes.
 */
import type { ImageMetadata } from 'astro'
import { releaseMonths, type ReleaseNote, type ReleaseTag } from '@awaitstep/ir'
import { parseFragment } from '@awaitstep/release-notes'
import { RELEASES_URL } from './site'

type ChangeTag = ReleaseTag

/** A note as the site shows it: its screenshot, if it has one, ready for `<Image>`. */
interface Change extends Omit<ReleaseNote, 'image' | 'link'> {
  picture?: { src: ImageMetadata; alt: string }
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
  const { image, link: _link, ...note } = parseFragment(id, source, new Set(Object.keys(PICTURES)))
  const picture = image && { src: PICTURES[image.file]!, alt: image.alt }
  return { ...note, ...(picture && { picture }) }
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
  description:
    'What changed in AwaitStep, month by month: the major features and critical fixes for people building durable workflows.',
  heading: 'What changed,\nmonth by month.',
  line: 'Major features and critical fixes, newest month first. GitHub lists every change.',
  releasesLabel: 'Versions and full notes on GitHub',
  releasesUrl: RELEASES_URL,
}

/** Every release note by UTC month, newest first; the same instant sorts by id, as the dashboard does. */
export const CHANGE_MONTHS = releaseMonths(
  loadChanges(
    import.meta.glob<string>('../../../web/release-notes/*.md', {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ),
)

/** Every release note, newest first, for the home page and the nav. */
export const CHANGES: readonly Change[] = CHANGE_MONTHS.flatMap(({ notes }) => notes)
