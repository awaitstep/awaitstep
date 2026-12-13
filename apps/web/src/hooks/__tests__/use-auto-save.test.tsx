import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useAutoSave } from '../use-auto-save'

const node = { id: 'a', type: 'step', position: { x: 0, y: 0 }, data: { irNode: { id: 'a' } } }

beforeEach(() => {
  vi.useFakeTimers()
  useWorkflowStore.setState({ isDirty: false, nodes: [node], edges: [] } as never)
})
afterEach(() => {
  vi.useRealTimers()
})

function change(patch: object) {
  act(() => {
    useWorkflowStore.setState(patch as never)
  })
}

describe('useAutoSave', () => {
  it('saves a dirty workflow once the delay has passed since the last change', () => {
    const save = vi.fn(async () => 'saved' as never)
    renderHook(() => useAutoSave({ enabled: true, delayMs: 1000, save }))
    change({ isDirty: true, nodes: [{ ...node, position: { x: 10, y: 0 } }] })
    vi.advanceTimersByTime(800)
    // Another move starts the wait again.
    change({ nodes: [{ ...node, position: { x: 20, y: 0 } }] })
    vi.advanceTimersByTime(800)
    expect(save).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('does not save once the workflow is clean again', () => {
    const save = vi.fn(async () => 'saved' as never)
    renderHook(() => useAutoSave({ enabled: true, delayMs: 1000, save }))
    change({ isDirty: true, nodes: [{ ...node, position: { x: 10, y: 0 } }] })
    change({ isDirty: false })
    vi.advanceTimersByTime(5000)
    expect(save).not.toHaveBeenCalled()
  })

  it('does not save while turned off', () => {
    const save = vi.fn(async () => 'saved' as never)
    renderHook(() => useAutoSave({ enabled: false, delayMs: 1000, save }))
    change({ isDirty: true, nodes: [{ ...node, position: { x: 10, y: 0 } }] })
    vi.advanceTimersByTime(5000)
    expect(save).not.toHaveBeenCalled()
  })
})
