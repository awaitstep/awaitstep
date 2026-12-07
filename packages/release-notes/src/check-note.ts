import {
  ORG_PAGES,
  ORG_SETTINGS_PAGES,
  type ReleaseHighlight,
  type ReleaseNote,
  type ReleaseNoteImage,
  type ReleaseNoteLink,
  type ReleaseSection,
} from '@awaitstep/ir'
import { MAX_HIGHLIGHTS, MAX_SECTION_ITEMS } from './body.js'
import { IMAGE_FILE, ISO_INSTANT, KINDS, TAGS } from './fragments.js'

const ID = /^[A-Za-z0-9_-]{1,100}$/
const HEADINGS: readonly string[] = ['Improvements', 'Fixes']

type Fail = (reason: string) => never

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function text(value: unknown, name: string, fail: Fail): string {
  if (typeof value !== 'string' || !value.trim()) return fail(`${name} must be non-empty text`)
  return value
}

function readHighlights(value: unknown, fail: Fail): ReleaseHighlight[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > MAX_HIGHLIGHTS)
    return fail(`highlights must be a list of at most ${MAX_HIGHLIGHTS}`)
  return value.map((point) => {
    if (!isRecord(point)) return fail('a highlight is { lead?, text }')
    const lead = point.lead === undefined ? undefined : text(point.lead, 'a highlight lead', fail)
    return { ...(lead && { lead }), text: text(point.text, 'a highlight', fail) }
  })
}

function readSections(value: unknown, fail: Fail): ReleaseSection[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) return fail('sections must be a list')
  return value.map((section) => {
    if (!isRecord(section) || !HEADINGS.includes(section.heading as string))
      return fail(`a section's heading is one of ${HEADINGS.join(', ')}`)
    const items = section.items
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_SECTION_ITEMS)
      return fail(`a section has 1 to ${MAX_SECTION_ITEMS} points`)
    return {
      heading: section.heading as ReleaseSection['heading'],
      items: items.map((item) => text(item, 'a section point', fail)),
    }
  })
}

function readImage(value: unknown, fail: Fail): ReleaseNoteImage | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value) || typeof value.file !== 'string' || !IMAGE_FILE.test(value.file))
    return fail('image.file must be a lower-case .webp file name')
  return { file: value.file, alt: text(value.alt, 'image.alt', fail) }
}

function readLink(value: unknown, fail: Fail): ReleaseNoteLink | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return fail('link is { label, page }')
  const label = text(value.label, 'link.label', fail)
  const { page } = value
  if (typeof page === 'string' && (ORG_PAGES as readonly string[]).includes(page))
    return { label, page: page as ReleaseNoteLink['page'] }
  if (isRecord(page) && (ORG_SETTINGS_PAGES as readonly string[]).includes(page.settings as string))
    return { label, page: { settings: page.settings } as ReleaseNoteLink['page'] }
  return fail('link.page must be an org page or { settings: <section> }')
}

/**
 * A note an extension supplies, checked as strictly as a fragment's shape and
 * rebuilt from known fields only, so nothing else reaches the API. Throws,
 * naming the source and note, on anything invalid. Extensions may link to
 * Cloud's own pages, such as Integrations.
 */
export function checkReleaseNote(note: unknown, source: string): ReleaseNote {
  const id = isRecord(note) && typeof note.id === 'string' ? note.id : '?'
  const fail: Fail = (reason) => {
    throw new Error(`${source}: release note "${id}": ${reason}`)
  }
  if (!isRecord(note)) return fail('is not an object')
  if (!ID.test(id)) return fail('id must be letters, digits, - or _')
  if (!(KINDS as readonly unknown[]).includes(note.kind))
    return fail(`kind must be one of ${KINDS.join(', ')}`)
  if (!(TAGS as readonly unknown[]).includes(note.tag))
    return fail(`tag must be one of ${TAGS.join(', ')}`)
  const date = note.date
  if (typeof date !== 'string' || !ISO_INSTANT.test(date) || Number.isNaN(Date.parse(date)))
    return fail('date must be an instant with a zone')
  const highlights = readHighlights(note.highlights, fail)
  const sections = readSections(note.sections, fail)
  const image = readImage(note.image, fail)
  const link = readLink(note.link, fail)
  return {
    id,
    kind: note.kind as ReleaseNote['kind'],
    tag: note.tag as ReleaseNote['tag'],
    date: new Date(date).toISOString(),
    title: text(note.title, 'title', fail),
    body: text(note.body, 'body', fail),
    ...(highlights && highlights.length > 0 && { highlights }),
    ...(sections && sections.length > 0 && { sections }),
    ...(image && { image }),
    ...(link && { link }),
  }
}
