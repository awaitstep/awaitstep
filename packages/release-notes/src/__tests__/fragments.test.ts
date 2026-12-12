import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_HIGHLIGHTS, MAX_SECTION_ITEMS } from '../body.js'
import { loadReleaseNotes, MAX_SHORT_LENGTH, parseFragment } from '../fragments.js'
import { newestReleaseNotes, RELEASE_NOTES_LIMIT } from '../newest.js'
import {
  fragmentFiles,
  IMAGES_DIR,
  imageFiles,
  RELEASE_NOTES_DIR,
  SELF_HOST_NOTES_DIR,
} from '../read-fs.js'

function fragment(overrides: Record<string, string> = {}, body = 'What changed.'): string {
  const fields = {
    kind: 'feature',
    tag: 'new',
    date: '2026-10-30T12:00:00.000Z',
    title: 'Audit log',
    link: 'audit',
    linkLabel: 'Open audit log',
    ...overrides,
  }
  const lines = Object.entries(fields).map(([key, value]) => `${key}: ${value}`)
  return `---\n${lines.join('\n')}\n---\n${body}\n`
}

describe('parseFragment', () => {
  it('reads a fragment into a note whose id is the file slug', () => {
    expect(parseFragment('rel_audit', fragment())).toEqual({
      id: 'rel_audit',
      kind: 'feature',
      tag: 'new',
      date: '2026-10-30T12:00:00.000Z',
      title: 'Audit log',
      body: 'What changed.',
      link: { label: 'Open audit log', page: 'audit' },
    })
  })

  it('reads a settings link as a settings destination', () => {
    expect(parseFragment('x', fragment({ link: 'settings/members' })).link?.page).toEqual({
      settings: 'members',
    })
  })

  it('keeps a colon inside a value', () => {
    expect(parseFragment('x', fragment({ title: 'Heads up: new keys' })).title).toBe(
      'Heads up: new keys',
    )
  })

  it.each([
    ['an unknown tag', { tag: 'shiny' }, 'unknown tag'],
    ['a bad date', { date: 'last week' }, 'bad date'],
    ['a bare number as a date', { date: '1' }, 'bad date'],
    ['a date without a zone', { date: '2026-10-30 12:00' }, 'bad date'],
    ['a date-only value', { date: '2026-10-30' }, 'bad date'],
    ['a quoted title', { title: '"Audit log"' }, 'must not be wrapped in quotes'],
    ['an unknown key', { titel: 'Audit log' }, 'unknown key "titel"'],
    ['an empty title', { title: '' }, 'title is required'],
    ['an unknown page', { link: 'nowhere' }, 'unknown page "nowhere"'],
    ['Cloud’s Integrations page', { link: 'integrations' }, 'which only Cloud has'],
    ['an unknown settings section', { link: 'settings/billing' }, 'unknown settings section'],
    ['an empty link label', { linkLabel: '' }, 'linkLabel is required'],
    ['an unknown kind', { kind: 'essay' }, 'kind "essay" is not one of'],
    ['a missing kind', { kind: '' }, 'kind is required'],
    ['a feature without a link', { link: '', linkLabel: '' }, 'a feature needs a link'],
  ])('rejects %s, naming the file', (_name, overrides, message) => {
    expect(() => parseFragment('rel_bad', fragment(overrides))).toThrow(
      new RegExp(`release-notes/rel_bad\\.md: .*${message}`),
    )
  })

  it('stores the date as a UTC instant, whatever zone it was written in', () => {
    expect(parseFragment('x', fragment({ date: '2026-10-30T12:00:00+02:00' })).date).toBe(
      '2026-10-30T10:00:00.000Z',
    )
  })

  it('reads a fragment saved with a BOM, CRLF line endings or a leading blank line', () => {
    const crlf = fragment().replace(/\n/g, '\r\n')
    expect(parseFragment('x', `\uFEFF${crlf}`).title).toBe('Audit log')
    expect(parseFragment('x', `\n\n${crlf}`).body).toBe('What changed.')
  })

  it('skips # comment lines in the frontmatter', () => {
    const raw = fragment().replace('---\n', '---\n# a note to authors\n')
    expect(parseFragment('x', raw).title).toBe('Audit log')
  })

  it('rejects a duplicate key', () => {
    const raw = fragment().replace('title: Audit log', 'title: Audit log\ntitle: Again')
    expect(() => parseFragment('x', raw)).toThrow('duplicate key "title"')
  })

  it.each([
    ['bold', 'This is **big**.', 'plain text'],
    ['code', 'Use `pnpm dev`.', 'plain text'],
    ['a link', 'See [the docs](https://x.dev).', 'plain text'],
    ['a Markdown heading', '# Heading\nthen text.', 'the paragraph has no headings'],
    ['a heading inside the paragraph', 'Text\n# Heading', 'the paragraph has no headings'],
    ['a second paragraph', 'One.\n\nTwo.', 'is not a "- " point'],
    ['a list before the paragraph', '- a\n- b', 'start the body with a paragraph'],
    ['points on a feature', 'Summary.\n\n- a', 'a note with points is a launch'],
    ['a bold lead on a feature', 'Summary.\n\n- **A.** b', 'only a launch'],
    ['an Improvements list on a feature', 'Summary.\n\n### Fixes\n- a', 'only a fixes note'],
  ])('rejects a body with %s', (_name, body, message) => {
    expect(() => parseFragment('x', fragment({}, body))).toThrow(message)
  })

  it('joins a body wrapped over several lines into one paragraph', () => {
    expect(parseFragment('x', fragment({}, 'First half\nsecond half.')).body).toBe(
      'First half second half.',
    )
  })

  it('rejects an empty body and a missing frontmatter', () => {
    expect(() => parseFragment('x', fragment({}, ''))).toThrow('body is required')
    expect(() => parseFragment('x', 'just text')).toThrow('missing frontmatter')
  })
})

describe('the four kinds of note', () => {
  const shot = { image: 'a.webp', imageAlt: 'The page' }
  const images = new Set(['a.webp'])
  const launch = (body: string, overrides: Record<string, string> = {}) =>
    parseFragment('x', fragment({ kind: 'launch', ...shot, ...overrides }, body), images)

  it('reads a launch’s points in order, with their bold leads', () => {
    const note = launch(
      'What changed,\nin short.\n\n- **Passkeys.** Sign in\n  with a key\n- #1 on the list',
    )
    expect(note.body).toBe('What changed, in short.')
    expect(note.highlights).toEqual([
      { lead: 'Passkeys.', text: 'Sign in with a key' },
      { text: '#1 on the list' },
    ])
  })

  it.each([
    ['without a screenshot', 'S.\n\n- a\n- b', { image: '', imageAlt: '' }, 'needs a screenshot'],
    ['with one point', 'S.\n\n- a', {}, 'at least 2'],
    [
      'with too many points',
      `S.\n\n${Array.from({ length: MAX_HIGHLIGHTS + 1 }, (_, i) => `- P${i}`).join('\n')}`,
      {},
      `at most ${MAX_HIGHLIGHTS} points`,
    ],
    ['with Markdown inside a point', 'S.\n\n- Use **this**\n- b', {}, 'plain text'],
    [
      'with a paragraph after its points',
      'S.\n\n- a\n- b\n\nClosing remark.',
      {},
      'is not a "- " point',
    ],
    ['with a heading inside its points', 'S.\n\n- a\n# H\n- b', {}, 'is not a heading here'],
    ['with a malformed point', 'S.\n\n- a\n-b\n- c', {}, '"-b" is not a "- " point'],
    ['with an empty point', 'S.\n\n- a\n-\n- c', {}, '"-" is not a "- " point'],
    ['with an empty bold lead', 'S.\n\n- ** ** a\n- b', {}, 'a bold lead is written'],
    [
      'with the full stop outside the lead',
      'S.\n\n- **Passkeys**. Sign in\n- b',
      {},
      'a bold lead is written',
    ],
  ])('rejects a launch %s', (_name, body, overrides, message) => {
    expect(() => launch(body, overrides)).toThrow(message)
  })

  it('reads a short note with no link', () => {
    const note = parseFragment(
      'x',
      fragment({ kind: 'short', link: '', linkLabel: '' }, 'Keys expire on the day you pick.'),
    )
    expect(note).toMatchObject({ kind: 'short', body: 'Keys expire on the day you pick.' })
    expect(note).not.toHaveProperty('link')
  })

  it.each([
    ['a picture', { ...shot }, 'Short.', 'has no picture'],
    ['points', {}, 'Short.\n\n- a', 'has no points'],
    [
      'too much text',
      {},
      'x'.repeat(MAX_SHORT_LENGTH + 1),
      `at most ${MAX_SHORT_LENGTH} characters`,
    ],
  ])('rejects a short note with %s', (_name, overrides, body, message) => {
    expect(() =>
      parseFragment('x', fragment({ kind: 'short', ...overrides }, body), images),
    ).toThrow(message)
  })

  it('reads a fixes note’s lists under their headings', () => {
    const body =
      'Smaller changes this week.\n\n### Improvements\n- Faster saves\n\n### Fixes\n- A long fix\n  that wraps\n- Another'
    const note = parseFragment(
      'x',
      fragment({ kind: 'fixes', tag: 'fixed', link: '', linkLabel: '' }, body),
    )
    expect(note.sections).toEqual([
      { heading: 'Improvements', items: ['Faster saves'] },
      { heading: 'Fixes', items: ['A long fix that wraps', 'Another'] },
    ])
    expect(note).not.toHaveProperty('highlights')
  })

  it.each([
    ['tagged new', { tag: 'new' }, 'S.\n\n### Fixes\n- a', 'tagged improved or fixed'],
    ['with points outside a list', {}, 'S.\n\n- a', 'under "### Improvements"'],
    ['with an unknown heading', {}, 'S.\n\n### Misc\n- a', 'is not one of Improvements, Fixes'],
    ['with an empty list', {}, 'S.\n\n### Fixes\n\n### Improvements\n- a', '"Fixes" has no points'],
    [
      'with a paragraph after its list',
      {},
      'S.\n\n### Fixes\n- a\n\nThanks to all.',
      'is not a "- " point',
    ],
    [
      'with a ## heading',
      {},
      'S.\n\n### Fixes\n- a\n## Improvements\n- b',
      'is not a heading here',
    ],
    ['with a heading twice', {}, 'S.\n\n### Fixes\n- a\n### Fixes\n- b', 'appears twice'],
    [
      'with too many points',
      {},
      `S.\n\n### Fixes\n${Array.from({ length: MAX_SECTION_ITEMS + 1 }, (_, i) => `- F${i}`).join('\n')}`,
      `more than ${MAX_SECTION_ITEMS}`,
    ],
  ])('rejects a fixes note %s', (_name, overrides, body, message) => {
    expect(() =>
      parseFragment('x', fragment({ kind: 'fixes', tag: 'fixed', ...overrides }, body)),
    ).toThrow(message)
  })

  it.each([
    [
      'a short fix',
      { kind: 'short', tag: 'fixed', link: '', linkLabel: '' },
      'not a note of its own',
    ],
    ['a feature fix', { kind: 'feature', tag: 'fixed', ...shot }, 'not a note of its own'],
    ['a launch fix', { kind: 'launch', tag: 'fixed', ...shot }, 'not a note of its own'],
    [
      'a short improvement',
      { kind: 'short', tag: 'improved', link: '', linkLabel: '' },
      'not a short note',
    ],
    [
      'an improved feature without a screenshot',
      { kind: 'feature', tag: 'improved' },
      'needs a screenshot',
    ],
  ])('sends %s to the fixes note', (_name, overrides, message) => {
    const body = overrides.kind === 'launch' ? 'S.\n\n- a\n- b' : 'S.'
    expect(() => parseFragment('x', fragment(overrides, body), images)).toThrow(message)
  })

  it('keeps an improved feature with a screenshot as a note of its own', () => {
    const note = parseFragment('x', fragment({ kind: 'feature', tag: 'improved', ...shot }), images)
    expect(note).toMatchObject({ kind: 'feature', tag: 'improved' })
  })

  it('rejects a link label without a link', () => {
    expect(() => parseFragment('x', fragment({ kind: 'short', link: '' }, 'S.'))).toThrow(
      'linkLabel without a link',
    )
  })
  it('reads an image with its alt text, checked against the images there are', () => {
    const raw = fragment({ image: 'audit.webp', imageAlt: 'The audit log, filtered' })
    expect(parseFragment('x', raw, new Set(['audit.webp'])).image).toEqual({
      file: 'audit.webp',
      alt: 'The audit log, filtered',
    })
  })

  it.each([
    ['an image without alt text', { image: 'a.webp' }, 'imageAlt is required'],
    ['alt text without an image', { imageAlt: 'Something' }, 'imageAlt without an image'],
    ['an image that is not there', { image: 'gone.webp', imageAlt: 'x' }, 'not in the images'],
    ['an image path', { image: '../a.webp', imageAlt: 'x' }, 'lower-case .webp'],
    ['an image of another type', { image: 'a.png', imageAlt: 'x' }, 'lower-case .webp'],
  ])('rejects %s, naming the file', (_name, overrides, message) => {
    expect(() => parseFragment('rel_bad', fragment(overrides), new Set(['a.webp']))).toThrow(
      new RegExp(`release-notes/rel_bad\\.md: .*${message}`),
    )
  })
})

describe('loadReleaseNotes', () => {
  it('leaves out an invalid fragment and reports it when given a handler', () => {
    const reported: string[] = []
    const notes = loadReleaseNotes(
      { '/r/ok.md': fragment(), '/r/bad.md': fragment({ tag: 'shiny' }) },
      RELEASE_NOTES_LIMIT,
      (error) => reported.push(error.message),
    )
    expect(notes.map((n) => n.id)).toEqual(['ok'])
    expect(reported).toEqual([expect.stringContaining('release-notes/bad.md')])
  })

  it('throws on an invalid fragment without a handler', () => {
    expect(() => loadReleaseNotes({ '/r/bad.md': fragment({ tag: 'shiny' }) })).toThrow('bad.md')
  })

  it('orders equal dates by code point, not locale', () => {
    const notes = loadReleaseNotes({ '/r/aa.md': fragment(), '/r/Ab.md': fragment() })
    expect(notes.map((n) => n.id)).toEqual(['Ab', 'aa'])
  })

  it('lists the newest first, ties by id', () => {
    const notes = loadReleaseNotes({
      '/r/old.md': fragment({ date: '2026-10-01T00:00:00.000Z' }),
      '/r/b.md': fragment({ date: '2026-10-05T00:00:00.000Z' }),
      '/r/a.md': fragment({ date: '2026-10-05T00:00:00.000Z' }),
    })
    expect(notes.map((n) => n.id)).toEqual(['a', 'b', 'old'])
  })

  it('keeps only the newest 20', () => {
    const files = Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [
        `/r/n${i}.md`,
        fragment({ date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString() }),
      ]),
    )
    const notes = loadReleaseNotes(files)
    expect(notes).toHaveLength(RELEASE_NOTES_LIMIT)
    expect(notes[0]!.id).toBe('n24')
    expect(notes.at(-1)!.id).toBe('n5')
  })
})

describe('newestReleaseNotes', () => {
  it('merges an extension’s notes into the app’s by date', () => {
    const of = (id: string, date: string) => ({ ...parseFragment(id, fragment({ date })) })
    const app = [of('b', '2026-10-05T00:00:00.000Z'), of('d', '2026-10-01T00:00:00.000Z')]
    const extension = [of('c', '2026-10-03T00:00:00.000Z')]
    expect(newestReleaseNotes([app, extension]).map((n) => n.id)).toEqual(['b', 'c', 'd'])
  })
})

// The build parses these too and fails on a bad one; here each is checked,
// not only the newest, and by name.
describe('the release notes on disk', () => {
  it.each([
    ['release-notes/', RELEASE_NOTES_DIR],
    ['release-notes/self-host/', SELF_HOST_NOTES_DIR],
  ])('parses every fragment in %s, with the images it names', (_name, dir) => {
    const files = fragmentFiles(dir)
    const total = Object.keys(files).length
    expect(total).toBeGreaterThan(0)
    expect(loadReleaseNotes(files, total, undefined, imageFiles())).toHaveLength(total)
  })

  it('offers only .webp screenshots, never a dotfile an editor or Finder left', () => {
    const dir = mkdtempSync(join(tmpdir(), 'whats-new-'))
    for (const file of ['a.webp', '.DS_Store', 'b.png']) writeFileSync(join(dir, file), '')
    expect([...imageFiles(dir)]).toEqual(['a.webp'])
  })

  // The changelog reads as a mix, not one template repeated.
  it('uses at least three kinds of note', () => {
    const files = { ...fragmentFiles(RELEASE_NOTES_DIR), ...fragmentFiles(SELF_HOST_NOTES_DIR) }
    const kinds = new Set(
      loadReleaseNotes(files, Infinity, undefined, imageFiles()).map((n) => n.kind),
    )
    expect(kinds.size).toBeGreaterThanOrEqual(3)
  })

  it('keeps every screenshot small and in use', () => {
    const files = { ...fragmentFiles(RELEASE_NOTES_DIR), ...fragmentFiles(SELF_HOST_NOTES_DIR) }
    const used = new Set(
      loadReleaseNotes(files, Infinity, undefined, imageFiles()).map((n) => n.image?.file),
    )
    for (const file of imageFiles()) {
      expect(used, `${file} is not named by any note`).toContain(file)
      expect(statSync(join(IMAGES_DIR, file)).size, file).toBeLessThan(200 * 1024)
    }
  })

  it('never reuses an id between the two folders', () => {
    const own = Object.keys(fragmentFiles(RELEASE_NOTES_DIR))
    expect(Object.keys(fragmentFiles(SELF_HOST_NOTES_DIR)).filter((f) => own.includes(f))).toEqual(
      [],
    )
  })

  it('keeps the template valid, with a one-sentence body free of authoring notes', () => {
    const raw = readFileSync(join(RELEASE_NOTES_DIR, '_template.md.example'), 'utf8')
    expect(parseFragment('template', raw).body).not.toMatch(/newest 20|never rename/)
  })
})
