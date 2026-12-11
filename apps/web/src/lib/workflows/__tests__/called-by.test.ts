import { describe, expect, it } from 'vitest'
import { calledByWarning, unshareNeedsAsking, unshareWarning } from '../called-by'

describe('calledByWarning', () => {
  it.each([
    [{ count: 0, first: [] }, null],
    [{ count: 1, first: ['Order Flow'] }, 'Called by Order Flow. It’ll fail its next deploy.'],
    [
      { count: 2, first: ['Order Flow', 'Billing'] },
      'Called by Order Flow and Billing. They’ll fail their next deploy.',
    ],
    [
      { count: 3, first: ['Order Flow', 'Billing'] },
      'Called by Order Flow and 2 more. They’ll fail their next deploy.',
    ],
    // Callers the reader cannot open are counted, not named.
    [
      { count: 2, first: ['Order Flow'] },
      'Called by Order Flow and 1 more. They’ll fail their next deploy.',
    ],
    [{ count: 1, first: [] }, 'Called by one workflow or function. It’ll fail its next deploy.'],
    [
      { count: 3, first: [] },
      'Called by 3 workflows or functions. They’ll fail their next deploy.',
    ],
  ])('says who calls it, or nothing: %j', (callers, expected) => {
    expect(calledByWarning(callers)).toBe(expected)
  })

  it('says nothing before the counts arrive', () => {
    expect(calledByWarning(undefined)).toBeNull()
  })
})

describe('unshareWarning', () => {
  it('says the callers in other workspaces fail until it is shared again', () => {
    expect(unshareWarning({ count: 1, first: ['Order Flow'] })).toBe(
      'Called by Order Flow. It’ll fail its next deploy until it’s shared again.',
    )
  })
})

describe('unshareNeedsAsking', () => {
  it.each([
    [{ count: 0, first: [] }, false],
    [{ count: 1, first: ['Order Flow'] }, true],
    [null, false],
  ])('asks only when something calls it: %j', (callers, expected) => {
    expect(unshareNeedsAsking(callers)).toBe(expected)
  })
})
