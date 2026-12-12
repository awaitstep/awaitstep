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
import { MAX_HIGHLIGHTS, readBody, type ParsedBody } from './body.js'
import { newestReleaseNotes, RELEASE_NOTES_LIMIT } from './newest.js'

export const TAGS: readonly ReleaseTag[] = ['new', 'improved', 'fixed']
export const KINDS: readonly ReleaseKind[] = ['launch', 'feature', 'short']
const KEYS = ['kind', 'tag', 'date', 'title', 'link', 'linkLabel', 'image', 'imageAlt'] as const
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/
/** An instant with an explicit zone, so the server and every browser read it the same way. */
export const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
/** A short note says it in a sentence or two. */
export const MAX_SHORT_LENGTH = 240
export const IMAGE_FILE = /^[a-z0-9][a-z0-9-]*\.webp$/
/** The changelog anchors each month by `YYYY-MM`, so no note's file name may take that form. */
const MONTH_ID = /^\d{4}-\d{2}$/

/**
 * An instant with a zone, as UTC (`2026-10-30T12:00:00.000Z`), or null when it
 * isn't one or falls outside years 0000-9999 once in UTC, where its month
 * would no longer read `YYYY-MM`.
 */
export function readInstant(value: unknown): string | null {
  if (typeof value !== 'string' || !ISO_INSTANT.test(value)) return null
  const time = Date.parse(value)
  if (Number.isNaN(time)) return null
  const iso = new Date(time).toISOString()
  return /^\d{4}-/.test(iso) ? iso : null
}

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
 * Which tag a kind takes and when it needs a screenshot, for fragments and
 * extension notes alike: a launch always shows one; a short note never does
 * and is an improvement or a fix.
 */
export function checkTagAndPicture(
  kind: ReleaseKind,
  tag: ReleaseTag,
  hasImage: boolean,
  fail: (reason: string) => never,
): void {
  if (kind === 'short') {
    if (hasImage) fail('a short note has no picture; use a feature')
    if (tag === 'new')
      fail('a short note is tagged improved or fixed; something new is a launch or a feature')
  }
  if (kind === 'launch' && !hasImage) fail('a launch needs a screenshot (image, imageAlt)')
}

/** What each kind may hold: a launch shows a picture and its points, a short note is a sentence or two. */
function checkKind(
  kind: ReleaseKind,
  tag: ReleaseTag,
  body: ParsedBody,
  image: ReleaseNoteImage | undefined,
  link: string | undefined,
  fail: (reason: string) => never,
): void {
  const { summary, items } = body
  if (kind !== 'launch' && items.some((item) => item.lead))
    fail('only a launch’s points have a **bold lead**')
  if ((kind === 'launch' || kind === 'feature') && !link) fail(`a ${kind} needs a link`)
  checkTagAndPicture(kind, tag, Boolean(image), fail)
  switch (kind) {
    case 'launch':
      if (items.length < 2) fail('a launch needs at least 2 "- " points')
      if (items.length > MAX_HIGHLIGHTS)
        fail(`at most ${MAX_HIGHLIGHTS} points, found ${items.length}`)
      return
    case 'feature':
      if (items.length > 0) fail('a feature is a paragraph; a note with points is a launch')
      return
    case 'short':
      if (items.length > 0) fail('a short note has no points')
      if (summary.length > MAX_SHORT_LENGTH)
        fail(`a short note is at most ${MAX_SHORT_LENGTH} characters, found ${summary.length}`)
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
  if (kind === 'fixes')
    return fail(slug, 'the fixes note is gone: a critical fix is a note of its own')
  if (!(KINDS as readonly string[]).includes(kind))
    return fail(slug, `kind "${kind}" is not one of ${KINDS.join(', ')}`)
  const tag = fields.get('tag')
  if (!tag || !(TAGS as readonly string[]).includes(tag)) return fail(slug, `unknown tag "${tag}"`)
  if (MONTH_ID.test(slug))
    return fail(slug, 'a note’s file name must not look like a month (YYYY-MM)')
  const date = fields.get('date')
  const instant = readInstant(date)
  if (!instant) return fail(slug, `bad date "${date}" (want 2026-10-30T12:00:00.000Z)`)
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
    date: instant,
    title,
    body: parsed.summary,
    ...(parsed.items.length > 0 && { highlights: parsed.items }),
    ...(image && { image }),
    ...(page && label && { link: { label, page: readLink(slug, page) } }),
  }
}

/**
 * Fragment files (path to raw text) to the notes of the newest whole months
 * that fit within `limit`, newest first, equal dates by id. A fragment that
 * does not parse is handed to `onInvalid` and left out; without one it throws,
 * so tests fail loudly.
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
