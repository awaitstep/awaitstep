import { describe, expect, it, vi } from 'vitest'
import { flushPendingEdits, holdPendingEdit, releasePendingEdit } from '../pending-edits'

describe('pending edits', () => {
  it('writes each held edit once, and none that was released', () => {
    const typed = vi.fn()
    const gone = vi.fn()
    holdPendingEdit(typed)
    holdPendingEdit(typed)
    holdPendingEdit(gone)
    releasePendingEdit(gone)
    flushPendingEdits()
    flushPendingEdits()
    expect(typed).toHaveBeenCalledTimes(1)
    expect(gone).not.toHaveBeenCalled()
  })
})
