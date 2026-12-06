import { describe, expect, it } from 'vitest'
import { runDurationMs } from '../run-result'

describe('runDurationMs', () => {
  const at = '2026-11-05T09:00:00.000Z'
  const later = '2026-11-05T09:00:01.200Z'

  it.each([
    ['complete', 1200],
    ['errored', 1200],
    ['terminated', 1200],
    ['running', null],
    ['paused', null],
  ])('times a run %s as %s', (status, ms) => {
    expect(runDurationMs({ status, createdAt: at, updatedAt: later })).toBe(ms)
  })
})
