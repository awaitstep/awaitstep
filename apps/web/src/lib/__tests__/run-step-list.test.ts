import { describe, it, expect } from 'vitest'
import type { RunStep } from '../api-client'
import { buildRunTimeline } from '../run-steps'
import {
  buildStepList,
  failedOnly,
  flatSteps,
  focusStep,
  runWhereabouts,
  stepsMeta,
  type StepGroup,
} from '../run-step-list'

let seq = 0
function step(overrides: Partial<RunStep> = {}): RunStep {
  seq += 1
  return {
    id: `rs-${seq}`,
    nodeId: null,
    stepName: `step-${seq}`,
    kind: 'do',
    stepIndex: 1,
    status: 'complete',
    attemptCount: 1,
    error: null,
    startedAt: `2026-11-11T13:00:${String(seq).padStart(2, '0')}.000Z`,
    endedAt: `2026-11-11T13:00:${String(seq).padStart(2, '0')}.500Z`,
    ...overrides,
  }
}

function list(steps: RunStep[], runStatus = 'complete', types = new Map<string, string>()) {
  const timeline = buildRunTimeline(steps, { status: runStatus, endedAt: null })
  return buildStepList({
    rows: timeline.rows,
    steps,
    runStatus,
    nodeNames: { fetch: 'Fetch company', loop: 'For each contact', crm: 'Write to CRM' },
    containment: new Map(),
    types,
  })
}

describe('buildStepList', () => {
  it('names steps by their node and keeps the provider label', () => {
    const [entry] = list([step({ nodeId: 'fetch', stepName: 'fetch-1' })])
    expect(entry).toMatchObject({ kind: 'step', name: 'Fetch company', label: 'fetch-1' })
  })

  it('folds a loop’s iterations into one row at the first one’s place', () => {
    const entries = list(
      [
        step({ nodeId: 'fetch' }),
        step({ nodeId: 'loop', stepName: 'work [0]' }),
        step({ nodeId: 'loop', stepName: 'work [1]', status: 'errored', error: 'boom' }),
        step({ nodeId: 'crm' }),
      ],
      'errored',
      new Map([['loop', 'loop']]),
    )
    expect(entries.map((e) => e.kind)).toEqual(['step', 'group', 'step'])
    const group = entries[1] as StepGroup
    expect(group).toMatchObject({ name: 'For each contact', meta: 'loop · 2 iterations' })
    // The worst iteration colours the group.
    expect(group.state).toBe('failed')
    expect(flatSteps(entries)).toHaveLength(4)
  })

  it('reads a timed-out wait as timed out, not failed', () => {
    const [entry] = list([
      step({ kind: 'waitForEvent', status: 'errored', error: 'WorkflowTimeoutError: no event' }),
    ])
    expect(entry!.kind === 'step' && entry.state).toBe('timedOut')
  })

  it('reads a sleep a terminated run never woke from as interrupted, not still sleeping', () => {
    const sleep = step({
      kind: 'sleep',
      status: 'waiting',
      startedAt: '2026-11-22T06:00:10.660Z',
      endedAt: '2026-11-22T06:00:20.660Z',
    })
    const runEndedAt = '2026-11-22T06:00:13.929Z'
    const timeline = buildRunTimeline([sleep], { status: 'terminated', endedAt: runEndedAt })
    const [entry] = buildStepList({
      rows: timeline.rows,
      steps: [sleep],
      runStatus: 'terminated',
      nodeNames: {},
      containment: new Map(),
      types: new Map(),
    })
    expect(entry!.kind === 'step' && entry.state).toBe('interrupted')
  })
})

describe('stepsMeta', () => {
  const items = (...ks: RunStep['kind'][]) => flatSteps(list(ks.map((kind) => step({ kind }))))
  const meta = (runStatus: string, billable: boolean, ...ks: RunStep['kind'][]) =>
    stepsMeta(items(...ks), { runStatus, long: false, billable })

  it.each([
    ['a finished run', 'complete', true, ['do', 'sleep', 'waitForEvent'], '3 billable steps'],
    ['a running run', 'running', true, ['do'], '1 billable step so far'],
    ['a run waiting on a sleep', 'waiting', true, ['do', 'sleep'], '2 billable steps so far'],
    [
      'rollbacks, not billed',
      'errored',
      true,
      ['do', 'rollback', 'rollback'],
      '1 billable step · 2 rollbacks',
    ],
    ['a rollback only', 'errored', true, ['rollback'], '0 billable steps · 1 rollback'],
    [
      'inline nodes, not billed',
      'complete',
      true,
      ['do', 'inline', 'inline'],
      '1 billable step · 2 inline',
    ],
    ['inline nodes in a test run', 'complete', false, ['do', 'inline'], '2 steps'],
    [
      'rollbacks while running',
      'running',
      true,
      ['do', 'rollback'],
      '1 billable step so far · 1 rollback',
    ],
    ['no steps yet', 'queued', true, [], '0 billable steps so far'],
    ['a test run', 'running', false, ['do', 'rollback'], '2 steps so far'],
    ['a finished test run', 'complete', false, ['do'], '1 step'],
  ] as const)('counts %s', (_, runStatus, billable, ks, expected) => {
    expect(meta(runStatus, billable, ...ks)).toBe(expected)
  })

  it("counts a loop's grouped iterations one by one", () => {
    const entries = list([
      step({ nodeId: 'loop', stepName: 'work [0]' }),
      step({ nodeId: 'loop', stepName: 'work [1]' }),
      step({ nodeId: 'crm' }),
    ])
    expect(entries.some((e) => e.kind === 'group')).toBe(true)
    expect(
      stepsMeta(flatSteps(entries), { runStatus: 'complete', long: false, billable: true }),
    ).toBe('3 billable steps')
  })

  it('keeps the billable count on a long list and adds the failures', () => {
    const all = flatSteps(
      list(
        [step(), step({ kind: 'rollback' }), step({ status: 'errored', error: 'boom' })],
        'errored',
      ),
    )
    expect(stepsMeta(all, { runStatus: 'errored', long: true, billable: true })).toBe(
      '2 billable steps · 1 rollback · 1 failed',
    )
    expect(stepsMeta(all, { runStatus: 'errored', long: true, billable: false })).toBe(
      '3 steps · 1 failed',
    )
  })
})

describe('failedOnly', () => {
  it('keeps failed steps and a group’s failed iterations only', () => {
    const entries = list([
      step({ nodeId: 'fetch' }),
      step({ nodeId: 'loop' }),
      step({ nodeId: 'loop', status: 'errored' }),
      step({ nodeId: 'crm', status: 'errored' }),
    ])
    const failed = failedOnly(entries)
    expect(failed.map((e) => e.kind)).toEqual(['group', 'step'])
    expect((failed[0] as StepGroup).items).toHaveLength(1)
  })
})

describe('focusStep and runWhereabouts', () => {
  it('says a run its tracker went quiet on stopped reporting, and holds its step still', () => {
    const items = flatSteps(
      list([step({ nodeId: 'fetch', status: 'running', endedAt: null })], 'lost'),
    )
    expect(runWhereabouts(items, 'lost')).toBe('Stopped reporting')
    expect(items[0]?.state).toBe('interrupted')
  })

  it('opens a paused run on the step it was paused in, held as paused', () => {
    const items = flatSteps(
      list(
        [
          step({ nodeId: 'fetch' }),
          step({ nodeId: 'crm', kind: 'sleep', status: 'waiting', endedAt: null }),
        ],
        'paused',
      ),
    )
    expect(items.map((i) => i.state)).toEqual(['done', 'paused'])
    expect(focusStep(items, 'paused')?.name).toBe('Write to CRM')
    expect(runWhereabouts(items, 'paused')).toBe('Paused')
  })

  it('opens a failed run on the step it stopped at', () => {
    const items = flatSteps(
      list([step({ nodeId: 'fetch' }), step({ nodeId: 'crm', status: 'errored' })], 'errored'),
    )
    expect(focusStep(items, 'errored')?.name).toBe('Write to CRM')
    expect(runWhereabouts(items, 'errored')).toBe('Stopped at Write to CRM')
  })

  it('opens a live run on the step in flight and says it is waiting', () => {
    const items = flatSteps(
      list(
        [
          step({ nodeId: 'fetch' }),
          step({ kind: 'waitForEvent', status: 'waiting', endedAt: null }),
        ],
        'running',
      ),
    )
    expect(focusStep(items, 'running')?.state).toBe('waiting')
    expect(runWhereabouts(items, 'running')).toBe('Waiting for an event')
  })

  it('says a live run with no steps yet is starting', () => {
    expect(runWhereabouts([], 'running')).toBe('Starting')
    expect(focusStep([], 'running')).toBeUndefined()
  })
})
