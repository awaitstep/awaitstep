import {
  ORG_PAGES,
  ORG_SETTINGS_PAGES,
  type OrgPage,
  type OrgSettingsPage,
  type ReleaseKind,
  type ReleaseNoteLink,
  type ReleaseNote,
  type ReleaseNoteImage,
  type ReleaseTag,
} from '@awaitstep/ir'
import { MAX_HIGHLIGHTS, MAX_SECTION_ITEMS, readBody, type ParsedBody } from './body.js'
import { newestReleaseNotes, RELEASE_NOTES_LIMIT } from './newest.js'

export const TAGS: readonly ReleaseTag[] = ['new', 'improved', 'fixed']
export const KINDS: readonly ReleaseKind[] = ['launch', 'feature', 'short', 'fixes']
const KEYS = ['kind', 'tag', 'date', 'title', 'link', 'linkLabel', 'image', 'imageAlt'] as const
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/
/** An instant with an explicit zone, so the server and every browser read it the same way. */
export const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
/** A short note says it in a sentence or two. */
export const MAX_SHORT_LENGTH = 240
export const IMAGE_FILE = /^[a-z0-9][a-z0-9-]*\.webp$/

function fail(slug: string, reason: string): never {
  throw new Error(`release-notes/${slug}.md: ${reason}`)
}

function readFields(slug: string, raw: string): { fields: Map<string, string>; body: string } {
  // An editor's byte-order mark or a leading blank line must not hide the frontmatter.
  const match = FRONTMATTER.exec(raw.replace(/^\uFEFF/, '').trimStart())
  if (!match) return fail(slug, 'missing frontmatter (--- ... ---)')
  const fields = new Map<string, string>()
  for (const line of match[1]!.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const colon = line.indexOf(':')
    if (colon < 1) return fail(slug, `frontmatter line "${line}" is not "key: value"`)
    const key = line.slice(0, colon).trim()
    if (!(KEYS as readonly string[]).includes(key)) return fail(slug, `unknown key "${key}"`)
    if (fields.has(key)) return fail(slug, `duplicate key "${key}"`)
    const value = line.slice(colon + 1).trim()
    if (/^(".*"|'.*')$/.test(value)) return fail(slug, `${key} must not be wrapped in quotes`)
    fields.set(key, value)
  }
  return { fields, body: match[2]!.trim() }
}

function readLink(slug: string, link: string): ReleaseNoteLink['page'] {
  if (link.startsWith('settings/')) {
    const section = link.slice('settings/'.length)
    if (!(ORG_SETTINGS_PAGES as readonly string[]).includes(section))
      return fail(slug, `unknown settings section "${section}"`)
    return { settings: section as OrgSettingsPage }
  }
  if (!(ORG_PAGES as readonly string[]).includes(link)) return fail(slug, `unknown page "${link}"`)
  // Only Cloud draws Integrations: a public note linking there is dead on self-hosted.
  if (link === 'integrations') return fail(slug, 'links to Integrations, which only Cloud has')
  return link as OrgPage
}

/** `image` names a file in the images folder; `imageAlt` says what it shows. */
function readImage(
  slug: string,
  fields: Map<string, string>,
  images: ReadonlySet<string> | undefined,
): ReleaseNoteImage | undefined {
  const file = fields.get('image')
  const alt = fields.get('imageAlt')
  if (!file) return alt ? fail(slug, 'imageAlt without an image') : undefined
  if (!IMAGE_FILE.test(file))
    return fail(slug, `image "${file}" must be a lower-case .webp file name`)
  if (!alt) return fail(slug, 'imageAlt is required with an image')
  if (images && !images.has(file)) return fail(slug, `image "${file}" is not in the images folder`)
  return { file, alt }
}

/**
 * What each kind may hold: a launch shows a picture and its points, a short
 * note is a sentence or two, a fixes note is its lists. Fixes and smaller
 * improvements live only in a fixes note.
 */
function checkKind(
  kind: ReleaseKind,
  tag: ReleaseTag,
  body: ParsedBody,
  image: ReleaseNoteImage | undefined,
  link: string | undefined,
  fail: (reason: string) => never,
): void {
  const { summary, items, sections } = body
  if (kind !== 'fixes' && sections.length > 0)
    fail('only a fixes note has "### Improvements" / "### Fixes" lists')
  if (kind !== 'launch' && items.some((item) => item.lead))
    fail('only a launch’s points have a **bold lead**')
  if ((kind === 'launch' || kind === 'feature') && !link) fail(`a ${kind} needs a link`)
  // A note of its own is for something new or a major change; every fix and
  // smaller improvement is a point in the open fixes note.
  if (tag === 'fixed' && kind !== 'fixes')
    fail('a fix is a point in the fixes note, not a note of its own')
  if (tag === 'improved' && kind === 'short')
    fail('a small improvement is a point in the fixes note, not a short note')
  if (tag === 'improved' && kind === 'feature' && !image)
    fail('an improved feature needs a screenshot; a smaller change is a point in the fixes note')
  switch (kind) {
    case 'launch':
      if (!image) fail('a launch needs a screenshot (image, imageAlt)')
      if (items.length < 2) fail('a launch needs at least 2 "- " points')
      if (items.length > MAX_HIGHLIGHTS)
        fail(`at most ${MAX_HIGHLIGHTS} points, found ${items.length}`)
      return
    case 'feature':
      if (items.length > 0) fail('a feature is a paragraph; a note with points is a launch')
      return
    case 'short':
      if (image) fail('a short note has no picture; use a feature')
      if (items.length > 0) fail('a short note has no points')
      if (summary.length > MAX_SHORT_LENGTH)
        fail(`a short note is at most ${MAX_SHORT_LENGTH} characters, found ${summary.length}`)
      return
    case 'fixes':
      if (tag === 'new') fail('a fixes note is tagged improved or fixed')
      if (image) fail('a fixes note has no picture')
      if (items.length > 0 || sections.length === 0)
        fail('a fixes note lists its points under "### Improvements" or "### Fixes"')
      for (const section of sections)
        if (section.items.length > MAX_SECTION_ITEMS)
          fail(`"${section.heading}" has more than ${MAX_SECTION_ITEMS} points`)
  }
}

/**
 * One fragment file to a release note, its id the file's slug. Throws, naming
 * the file, on anything invalid. Given `images`, the files the web app serves
 * from `/whats-new/`, a note's image must be one of them.
 */
export function parseFragment(
  slug: string,
  raw: string,
  images?: ReadonlySet<string>,
): ReleaseNote {
  const reject = (reason: string): never => fail(slug, reason)
  const { fields, body } = readFields(slug, raw)
  const kind = fields.get('kind')
  if (!kind) return fail(slug, `kind is required: one of ${KINDS.join(', ')}`)
  if (!(KINDS as readonly string[]).includes(kind))
    return fail(slug, `kind "${kind}" is not one of ${KINDS.join(', ')}`)
  const tag = fields.get('tag')
  if (!tag || !(TAGS as readonly string[]).includes(tag)) return fail(slug, `unknown tag "${tag}"`)
  const date = fields.get('date')
  if (!date || !ISO_INSTANT.test(date) || Number.isNaN(Date.parse(date)))
    return fail(slug, `bad date "${date}" (want 2026-10-30T12:00:00.000Z)`)
  const title = fields.get('title')
  if (!title) return fail(slug, 'title is required')
  const parsed = readBody(body, reject)
  const image = readImage(slug, fields, images)
  const page = fields.get('link')
  const label = fields.get('linkLabel')
  if (page && !label) return fail(slug, 'linkLabel is required with a link')
  if (label && !page) return fail(slug, 'linkLabel without a link')
  checkKind(kind as ReleaseKind, tag as ReleaseTag, parsed, image, page, reject)
  return {
    id: slug,
    kind: kind as ReleaseKind,
    tag: tag as ReleaseTag,
    date: new Date(date).toISOString(),
    title,
    body: parsed.summary,
    ...(parsed.items.length > 0 && { highlights: parsed.items }),
    ...(parsed.sections.length > 0 && { sections: parsed.sections }),
    ...(image && { image }),
    ...(page && label && { link: { label, page: readLink(slug, page) } }),
  }
}

/**
 * Fragment files (path to raw text) to the newest `limit` notes, newest first,
 * equal dates by id. A fragment that does not parse is handed to `onInvalid`
 * and left out; without one it throws, so tests fail loudly.
 */
export function loadReleaseNotes(
  files: Record<string, string>,
  limit: number = RELEASE_NOTES_LIMIT,
  onInvalid?: (error: Error) => void,
  images?: ReadonlySet<string>,
): ReleaseNote[] {
  const notes: ReleaseNote[] = []
  for (const [path, raw] of Object.entries(files)) {
    try {
      notes.push(parseFragment(path.replace(/^.*\//, '').replace(/\.md$/, ''), raw, images))
    } catch (error) {
      if (!onInvalid) throw error
      onInvalid(error as Error)
    }
  }
  return newestReleaseNotes([notes], limit)
}
