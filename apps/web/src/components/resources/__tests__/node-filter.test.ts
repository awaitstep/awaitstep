import { describe, expect, it } from 'vitest'
import { categoryOptions, shownSections } from '../node-filter'

describe('node filter', () => {
  it('gives the Category select All first, then the server’s categories with their counts', () => {
    expect(
      categoryOptions({
        counts: { all: 4, installed: 3, available: 1 },
        categories: [
          { name: 'AI', count: 1 },
          { name: 'Messaging', count: 3 },
        ],
      }),
    ).toEqual([
      { value: 'All', label: 'All', count: 4 },
      { value: 'AI', label: 'AI', count: 1 },
      { value: 'Messaging', label: 'Messaging', count: 3 },
    ])
  })

  it.each([
    ['all', { installed: true, available: true }],
    ['installed', { installed: true, available: false }],
    ['available', { installed: false, available: true }],
  ] as const)('shows the sections the %s pill leaves', (show, sections) => {
    expect(shownSections(show)).toEqual(sections)
  })
})
