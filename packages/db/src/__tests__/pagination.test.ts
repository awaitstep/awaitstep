import { describe, it, expect } from 'vitest'
import { encodeCursor, decodeCursor, clampLimit, isCursor, paginateResults } from '../pagination.js'

describe('encodeCursor / decodeCursor', () => {
  it('round-trips id and timestamp', () => {
    const id = 'abc123'
    const timestamp = '2026-03-29T10:00:00.000Z'
    const cursor = encodeCursor(id, timestamp)
    expect(cursor).toBe('abc123_2026-03-29T10:00:00.000Z')
    const decoded = decodeCursor(cursor)
    expect(decoded).toEqual({ id, timestamp })
  })

  it('handles id containing underscores (nanoid)', () => {
    const cursor = encodeCursor('a_b_c', '2026-01-01T00:00:00.000Z')
    const decoded = decodeCursor(cursor)
    expect(decoded.id).toBe('a_b_c')
    expect(decoded.timestamp).toBe('2026-01-01T00:00:00.000Z')
  })

  it('throws on invalid cursor (no underscore)', () => {
    expect(() => decodeCursor('nounderscore')).toThrow('Invalid cursor')
  })
})

describe('isCursor', () => {
  it('accepts what encodeCursor makes, with or without milliseconds', () => {
    expect(isCursor(encodeCursor('a_b', '2026-10-29T10:00:00.000Z'))).toBe(true)
    expect(isCursor('wf-1_2026-10-29T10:00:00Z')).toBe(true)
  })

  it('refuses garbage and instants the database would refuse', () => {
    for (const bad of [
      'garbage',
      'x_2026-99-99',
      'x_2026-13-01T00:00:00.000Z',
      'x_2026-02-31T00:00:00.000Z',
      'x_2026-01-01T24:00:00.000Z',
      'x_2026-10-29T10:00:00.000+01:00',
      '_2026-10-29T10:00:00.000Z',
    ]) {
      expect(isCursor(bad), bad).toBe(false)
    }
  })
})

describe('clampLimit', () => {
  it.each([
    [undefined, 50],
    [null, 50],
    [0, 1],
    [200, 100],
    [50, 50],
  ])('clamps %s to %s', (input, expected) => {
    expect(clampLimit(input)).toBe(expected)
  })
})

describe('paginateResults', () => {
  const makeRow = (id: string, createdAt: string) => ({ id, createdAt })

  it('returns all rows with no nextCursor when under limit', () => {
    const rows = [makeRow('a', '2026-03-01'), makeRow('b', '2026-02-01')]
    const result = paginateResults(rows, 5, (r) => r.createdAt)
    expect(result.data).toHaveLength(2)
    expect(result.nextCursor).toBeNull()
  })

  it('returns all rows with no nextCursor when exactly at limit', () => {
    const rows = [makeRow('a', '2026-03-01'), makeRow('b', '2026-02-01')]
    const result = paginateResults(rows, 2, (r) => r.createdAt)
    expect(result.data).toHaveLength(2)
    expect(result.nextCursor).toBeNull()
  })

  it('trims to limit and returns nextCursor when over limit', () => {
    const rows = [
      makeRow('a', '2026-03-01'),
      makeRow('b', '2026-02-01'),
      makeRow('c', '2026-01-01'),
    ]
    const result = paginateResults(rows, 2, (r) => r.createdAt)
    expect(result.data).toHaveLength(2)
    expect(result.data.map((r) => r.id)).toEqual(['a', 'b'])
    expect(result.nextCursor).toBe('b_2026-02-01')
  })
})
