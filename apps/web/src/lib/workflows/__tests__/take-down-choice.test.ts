import { describe, expect, it } from 'vitest'
import { takeDownChoice } from '../take-down-choice'

const account = (accountId: string) => ({
  accountId,
  account: accountId,
  version: 1,
  deployedAt: '',
})
const a = account('a')
const b = account('b')

describe('takeDownChoice', () => {
  it.each([
    ['stops the only account', [a], 'a', { target: a, choosing: false }],
    ['asks which of two', [a, b], 'b', { target: b, choosing: true }],
    ['keeps its account when a newer one goes live', [b, a], 'a', { target: a, choosing: true }],
    ['stops nothing once the picked one is gone', [a], 'b', { target: undefined, choosing: true }],
    ['has nothing to stop', [], null, { target: undefined, choosing: false }],
    ['has nothing left to stop', [], 'a', { target: undefined, choosing: false }],
  ])('%s', (_, live, choice, expected) => {
    expect(takeDownChoice(live, choice)).toEqual(expected)
  })
})
