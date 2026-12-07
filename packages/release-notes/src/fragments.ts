import {
  ORG_PAGES,
  ORG_SETTINGS_PAGES,
  type OrgPage,
  type OrgSettingsPage,
  type ReleaseNote,
  type ReleaseNoteImage,
  type ReleaseTag,
} from '@awaitstep/ir'
import { newestReleaseNotes, RELEASE_NOTES_LIMIT } from './newest.js'

const TAGS: readonly ReleaseTag[] = ['new', 'improved', 'fixed']
const KEYS = ['tag', 'date', 'title', 'link', 'linkLabel', 'image', 'imageAlt'] as const
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/
/** An instant with an explicit zone, so the server and every browser read it the same way. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
/** Text is plain: neither the sheet nor the site renders Markdown. */
const MARKDOWN = /\*\*|`|\]\(|^#{1,6}\s/
const HIGHLIGHT = /^-\s+(.*)$/
/** Enough to say what a release brings; more belongs in the docs. */
export const MAX_HIGHLIGHTS = 6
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

function readLink(slug: string, link: string | undefined): ReleaseNote['link']['page'] {
  if (!link) return fail(slug, 'link is required')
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

/**
 * The body: one plain paragraph, then, after a blank line, an optional list of
 * `- ` highlights; a highlight may wrap onto the lines below it.
 */
function readBody(slug: string, body: string): { summary: string; highlights: string[] } {
  if (!body) return fail(slug, 'body is required')
  const [paragraph, list, ...rest] = body.split(/\r?\n\s*\r?\n/)
  if (rest.length > 0)
    return fail(slug, 'body is one paragraph, then at most one list of "- " highlights')
  const lines = paragraph!.split(/\r?\n/).map((line) => line.trim())
  if (lines.some((line) => HIGHLIGHT.test(line)))
    return fail(slug, 'start the body with a paragraph; highlights follow after a blank line')
  const summary = lines.join(' ')
  const highlights: string[] = []
  for (const line of list === undefined ? [] : list.split(/\r?\n/).map((l) => l.trim())) {
    const item = HIGHLIGHT.exec(line)?.[1]?.trim()
    // A line that is not a new "- " item wraps the one before it.
    if (item) highlights.push(item)
    else if (highlights.length > 0 && line) highlights[highlights.length - 1] += ` ${line}`
    else return fail(slug, `highlight "${line}" is not a "- " line`)
  }
  if (highlights.length > MAX_HIGHLIGHTS)
    return fail(slug, `at most ${MAX_HIGHLIGHTS} highlights, found ${highlights.length}`)
  if ([summary, ...highlights].some((text) => MARKDOWN.test(text)))
    return fail(slug, 'body is plain text: no Markdown')
  return { summary, highlights }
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
 * One fragment file to a release note, its id the file's slug. Throws, naming
 * the file, on anything invalid. Given `images`, the files the web app serves
 * from `/whats-new/`, a note's image must be one of them.
 */
export function parseFragment(
  slug: string,
  raw: string,
  images?: ReadonlySet<string>,
): ReleaseNote {
  const { fields, body } = readFields(slug, raw)
  const tag = fields.get('tag')
  if (!tag || !(TAGS as readonly string[]).includes(tag)) return fail(slug, `unknown tag "${tag}"`)
  const date = fields.get('date')
  if (!date || !ISO_INSTANT.test(date) || Number.isNaN(Date.parse(date)))
    return fail(slug, `bad date "${date}" (want 2026-10-30T12:00:00.000Z)`)
  const title = fields.get('title')
  if (!title) return fail(slug, 'title is required')
  const { summary, highlights } = readBody(slug, body)
  const image = readImage(slug, fields, images)
  const label = fields.get('linkLabel')
  if (!label) return fail(slug, 'linkLabel is required')
  return {
    id: slug,
    tag: tag as ReleaseTag,
    date: new Date(date).toISOString(),
    title,
    body: summary,
    ...(highlights.length > 0 && { highlights }),
    ...(image && { image }),
    link: { label, page: readLink(slug, fields.get('link')) },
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
