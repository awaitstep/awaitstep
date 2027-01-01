import { describe, expect, it } from 'vitest'
import { afterSave, unsavedMoves } from './moves'

describe('what waits for Save', () => {
  it('counts only moved nodes the workflow still has', () => {
    const held = { a: { x: 1, y: 2 }, gone: { x: 3, y: 4 } }
    expect(unsavedMoves(held, ['a', 'b'])).toEqual([['a', { x: 1, y: 2 }]])
    expect(unsavedMoves(held, ['b'])).toEqual([])
  })

  it('lets go of what was written, and keeps what failed or moved again meanwhile', () => {
    const sent: [string, { x: number; y: number }][] = [
      ['a', { x: 1, y: 1 }],
      ['b', { x: 2, y: 2 }],
      ['c', { x: 3, y: 3 }],
    ]
    const held = { a: { x: 1, y: 1 }, b: { x: 2, y: 2 }, c: { x: 9, y: 9 } }
    expect(afterSave(held, sent, ['a', 'c'])).toEqual({ b: { x: 2, y: 2 }, c: { x: 9, y: 9 } })
  })
})
