import { describe, expect, it } from 'vitest'
import { MAX_POLLED_RUNS, runningIds, runsMoved } from '../run-statuses'

const row = (id: string, status: string) => ({ id, status })

describe('runningIds', () => {
  it('asks about the rows still going, paused and queued ones too', () => {
    const rows = [
      row('a', 'running'),
      row('b', 'complete'),
      row('c', 'paused'),
      row('d', 'errored'),
      row('e', 'queued'),
      row('f', 'terminated'),
    ]
    expect(runningIds(rows)).toEqual(['a', 'c', 'e'])
  })

  it('asks about no more than one request may name, newest first', () => {
    const rows = Array.from({ length: MAX_POLLED_RUNS + 5 }, (_, i) => row(`r${i}`, 'running'))
    const ids = runningIds(rows)
    expect(ids).toHaveLength(MAX_POLLED_RUNS)
    expect(ids[0]).toBe('r0')
  })
})

describe('runsMoved', () => {
  const rows = [row('a', 'running'), row('b', 'complete')]

  it.each([
    ['nothing changed', [row('a', 'running')], false],
    ['a run ended', [row('a', 'complete')], true],
    ['a run paused', [row('a', 'paused')], true],
    ['a run is gone', [], true],
  ])('answers when %s', (_, statuses, moved) => {
    expect(runsMoved(rows, ['a'], statuses)).toBe(moved)
  })
})
