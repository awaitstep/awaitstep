import { describe, expect, it } from 'vitest'
import { checkReleaseNote, checkReleaseNotes } from '../check-note.js'
import { RELEASE_NOTES_LIMIT } from '../newest.js'

const NOTE = {
  id: 'cloud-billing',
  kind: 'launch',
  tag: 'new',
  date: '2026-12-01T12:00:00+01:00',
  title: 'Billing',
  body: 'Pay by card.',
  highlights: [{ lead: 'Invoices.', text: 'Download them.' }, { text: 'Change plan any time.' }],
  image: { file: 'billing.webp', alt: 'The billing page' },
  link: { label: 'Open Integrations', page: 'integrations' },
}

describe('checkReleaseNote', () => {
  it('keeps a valid extension note, its date as UTC, and drops fields it does not know', () => {
    expect(checkReleaseNote({ ...NOTE, secret: 'x', html: '<b>' }, 'cloud')).toEqual({
      ...NOTE,
      date: '2026-12-01T11:00:00.000Z',
    })
  })

  it.each([
    ['a link with no page', { link: { label: 'x' } }, 'link.page'],
    [
      'a settings section that is not there',
      { link: { label: 'x', page: { settings: 'billing' } } },
      'link.page',
    ],
    ['an image path', { image: { file: '../x.webp', alt: 'x' } }, 'image.file'],
    ['highlights written as text', { highlights: ['a', 'b'] }, 'a highlight is'],
    [
      'the old fixes lists',
      { sections: [{ heading: 'Fixes', items: ['a'] }] },
      'sections are gone',
    ],
    ['the old fixes kind', { kind: 'fixes' }, 'kind must be one of'],
    ['a launch without a screenshot', { image: undefined }, 'needs a screenshot'],
    ['a new short note', { kind: 'short', image: undefined }, 'tagged improved or fixed'],
    ['an unknown kind', { kind: 'essay' }, 'kind must be one of'],
    ['a date without a zone', { date: '2026-12-01' }, 'date must be'],
    ['a date past year 9999 in UTC', { date: '9999-12-31T23:59-12:00' }, 'date must be'],
    ['an empty title', { title: ' ' }, 'title must be'],
  ])('rejects %s, naming the extension and note', (_name, change, message) => {
    expect(() => checkReleaseNote({ ...NOTE, ...change }, 'cloud')).toThrow(
      new RegExp(`^cloud: release note "cloud-billing": .*${message}`),
    )
  })

  it.each([
    ['a fix', { kind: 'short', tag: 'fixed' }],
    ['a new feature', { kind: 'feature', tag: 'new' }],
  ])('accepts %s without a screenshot', (_name, change) => {
    const note = { ...NOTE, ...change, image: undefined, highlights: undefined }
    expect(checkReleaseNote(note, 'cloud')).toMatchObject(change)
  })

  it('rejects something that is not a note', () => {
    expect(() => checkReleaseNote('hi', 'cloud')).toThrow('is not an object')
  })
})

describe('checkReleaseNotes', () => {
  const fixes = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...NOTE,
      id: `fix-${i}`,
      kind: 'short',
      tag: 'fixed',
      image: undefined,
      highlights: undefined,
    }))

  // What's new keeps the newest month whole, so a month must be bounded here.
  it(`refuses an extension with more than ${RELEASE_NOTES_LIMIT} notes in one month`, () => {
    expect(checkReleaseNotes(fixes(RELEASE_NOTES_LIMIT), 'cloud')).toHaveLength(RELEASE_NOTES_LIMIT)
    expect(() => checkReleaseNotes(fixes(RELEASE_NOTES_LIMIT + 1), 'cloud')).toThrow(
      /^cloud: 21 release notes in 2026-12/,
    )
  })
})
