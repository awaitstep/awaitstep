import { describe, expect, it } from 'vitest'
import { availableSlug, slugSiblingPrefix, MAX_SLUG_LENGTH } from '../slugs.js'

describe('availableSlug', () => {
  it('keeps a free base, else steps past siblings and reserved pages', () => {
    expect(availableSlug('workspace', 'ops', () => false)).toBe('ops')
    expect(availableSlug('workspace', 'ops', (s) => s === 'ops')).toBe('ops-2')
    expect(availableSlug('workspace', 'ops', (s) => s === 'ops' || s === 'ops-2')).toBe('ops-3')
    expect(availableSlug('workspace', 'settings', () => false)).toBe('settings-2')
  })

  it('never exceeds the slug cap when suffixing', () => {
    const long = 'a'.repeat(MAX_SLUG_LENGTH)
    const slug = availableSlug('project', long, (s) => s === long)
    expect(slug).toHaveLength(MAX_SLUG_LENGTH)
    expect(slug.endsWith('-2')).toBe(true)
    const hyphenEdge = `${'b'.repeat(MAX_SLUG_LENGTH - 3)}-cc`
    expect(availableSlug('project', hyphenEdge, (s) => s === hyphenEdge)).toBe(
      `${'b'.repeat(MAX_SLUG_LENGTH - 3)}-2`,
    )
  })
})

describe('slugSiblingPrefix', () => {
  it.each(['ops', `${'a'.repeat(MAX_SLUG_LENGTH)}`, `${'b'.repeat(MAX_SLUG_LENGTH - 9)}-cccccccc`])(
    'begins every slug %s can step to',
    (base) => {
      const taken = new Set<string>()
      for (let i = 0; i < 12; i++) {
        const slug = availableSlug('project', base, (s) => taken.has(s))
        expect(slug.startsWith(slugSiblingPrefix(base))).toBe(true)
        taken.add(slug)
      }
    },
  )
})
