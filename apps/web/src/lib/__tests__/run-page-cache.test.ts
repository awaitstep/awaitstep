import { describe, expect, it } from 'vitest'
import { withRecord, withState, withSteps, type HeldRunPage } from '../run-page-cache'

const record = (status: string, updatedAt = 'a') => ({
  status,
  output: null,
  error: null,
  updatedAt,
})
const steps = (...ids: string[]) => ({
  data: ids.map((id) => ({ id })) as NonNullable<HeldRunPage['steps']>['data'],
  coalescedInto: {},
})
const held = (status = 'running'): HeldRunPage =>
  ({
    run: { id: 'r', isCall: false, ...record(status) },
    steps: steps('s1'),
    graph: { ir: '{}', nodes: { nodes: [], custom: [] } },
  }) as unknown as HeldRunPage

describe('a run page as held', () => {
  it('takes a record without touching its steps or graph, and nothing when nothing moved', () => {
    const page = held()
    expect(withRecord(page, record('running'))).toBe(page)
    const moved = withRecord(page, record('paused', 'b'))!
    expect(moved.run).toMatchObject({ id: 'r', status: 'paused', updatedAt: 'b' })
    expect(moved.steps).toBe(page.steps)
    expect(moved.graph).toBe(page.graph)
  })

  it('does not start an ended run again', () => {
    const page = held('terminated')
    expect(withRecord(page, record('running', 'b'))).toBe(page)
  })

  it('takes steps, keeping the ones shown when they could not be read', () => {
    const page = held()
    expect(withSteps(page, steps('s1', 's2'))!.steps).toEqual(steps('s1', 's2'))
    const failed = { ...steps(), notice: 'n', unavailable: true as const }
    expect(withSteps(page, failed)!.steps).toEqual({ ...steps('s1'), unavailable: true })
    expect(withSteps(page, steps('s2'))!.run).toBe(page.run)
  })

  it('takes one poll of both, and writes nothing into a page that is not held', () => {
    const next = withState(held(), { record: record('complete', 'b'), steps: steps('s1', 's2') })
    expect(next).toMatchObject({ run: { status: 'complete' }, steps: steps('s1', 's2') })
    expect(next.graph).toEqual(held().graph)
    expect(withRecord(undefined, record('running'))).toBeUndefined()
    expect(withSteps(undefined, steps())).toBeUndefined()
  })
})
