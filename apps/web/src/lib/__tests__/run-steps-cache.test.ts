import { describe, expect, it } from 'vitest'
import type { RunStep } from '../api-client'
import { keepShown, patchRun } from '../run-steps-cache'

const rows = (...ids: string[]) => ({
  data: ids.map((id) => ({ id }) as RunStep),
  coalescedInto: {},
})

describe('keepShown', () => {
  it('takes what was read, unless it could not be read and steps are shown', () => {
    const failed = { ...rows(), notice: 'n', unavailable: true as const }
    expect(keepShown(rows('a'), rows('b'))).toEqual(rows('b'))
    expect(keepShown(rows('a'), failed)).toEqual({ ...rows('a'), unavailable: true })
    expect(keepShown(rows(), failed)).toBe(failed)
    expect(keepShown(undefined, failed)).toBe(failed)
  })

  it('says no more that steps were unreadable, or the last, once others are read', () => {
    expect(keepShown({ ...rows('a'), unavailable: true, settled: true }, rows('b'))).toEqual(
      rows('b'),
    )
  })
})

describe('patchRun', () => {
  const run = (status: string) => ({ id: 'r', status, output: null, error: null, updatedAt: 'b' })
  const patch = (status: string) => ({ status, output: '1', error: null, updatedAt: 'a' })

  it.each([
    ['running', 'complete', 'complete'],
    ['running', 'paused', 'paused'],
    ['terminated', 'running', 'terminated'],
    ['terminated', 'complete', 'complete'],
  ])('a run that is %s and sent %s is %s, whichever time is later', (held, sent, shown) => {
    expect(patchRun(run(held), patch(sent))).toMatchObject({ id: 'r', status: shown })
  })

  it('patches nothing that is not held', () => {
    expect(patchRun(undefined, patch('running'))).toBeUndefined()
  })
})
