import { describe, expect, it } from 'vitest'
import { checkReleaseNote } from '../check-note.js'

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
    ['sections that are not a list', { sections: { heading: 'Fixes' } }, 'sections must be a list'],
    ['an unknown heading', { sections: [{ heading: 'Misc', items: ['a'] }] }, 'heading is one of'],
    ['an unknown kind', { kind: 'essay' }, 'kind must be one of'],
    ['a date without a zone', { date: '2026-12-01' }, 'date must be'],
    ['an empty title', { title: ' ' }, 'title must be'],
  ])('rejects %s, naming the extension and note', (_name, change, message) => {
    expect(() => checkReleaseNote({ ...NOTE, ...change }, 'cloud')).toThrow(
      new RegExp(`^cloud: release note "cloud-billing": .*${message}`),
    )
  })

  it('rejects something that is not a note', () => {
    expect(() => checkReleaseNote('hi', 'cloud')).toThrow('is not an object')
  })
})
