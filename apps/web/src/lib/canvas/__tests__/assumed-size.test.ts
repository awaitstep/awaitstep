import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import { withAssumedSize } from '../assumed-size'

const base: Node = { id: 'a', type: 'step', position: { x: 0, y: 0 }, data: {} }

describe('withAssumedSize', () => {
  // React Flow takes `handles` over the handles it measured, so a measured
  // node given assumed ones would draw and snap edges to phantom points.
  it('passes a measured node through without assumed handles', () => {
    const measured = { ...base, measured: { width: 220, height: 52 } }
    expect(withAssumedSize(measured)).toBe(measured)
  })

  it('gives back the measured size a node lost, without assumed handles', () => {
    const node = withAssumedSize(base, { width: 220, height: 52 })
    expect(node.measured).toEqual({ width: 220, height: 52 })
    expect(node.handles).toBeUndefined()
  })

  it('uses the size React Flow measured over a different one on the node', () => {
    const stale = { ...base, measured: { width: 220, height: 80 } }
    expect(withAssumedSize(stale, { width: 220, height: 52 }).measured).toEqual({
      width: 220,
      height: 52,
    })
  })

  it('gives a node never drawn a size no drawn node has, so it is always measured', () => {
    const node = withAssumedSize(base)
    expect(Number.isInteger(node.measured?.height)).toBe(false)
    expect(node.handles?.map((handle) => handle.id)).toHaveLength(4)
  })

  it('gives the Trigger node only the handle it has', () => {
    const trigger = withAssumedSize({ ...base, id: 'trigger', type: 'trigger' })
    expect(trigger.handles).toHaveLength(1)
    expect(trigger.handles?.[0]?.type).toBe('source')
  })

  it('returns the same object for an unchanged node', () => {
    expect(withAssumedSize(base)).toBe(withAssumedSize(base))
  })
})
