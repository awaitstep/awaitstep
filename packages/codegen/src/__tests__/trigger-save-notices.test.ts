import { describe, expect, it } from 'vitest'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { handlerModuleScaffold } from '../handlers.js'
import { triggerFetchScaffold, triggerScheduledScaffold } from '../trigger-module.js'
import { triggerSaveNotices, type TriggerSaveInput } from '../trigger-save-notices.js'

const FETCH = 'handlers/fetch.ts'
const SCHEDULED = 'handlers/scheduled.ts'
const plain: WorkflowTrigger = { inputs: [], http: { method: 'POST' } }
const configured: WorkflowTrigger = {
  inputs: [{ name: 'email', type: 'string' }],
  http: { method: 'POST' },
  schedules: ['0 9 * * *'],
}
const own = 'export default () => new Response("mine")'
const ownCalling = `import { httpTrigger } from "#awaitstep/trigger";\nexport default httpTrigger`
const defaultFetch = handlerModuleScaffold({ kind: 'fetch', target: 'workflow' })

function notices(input: Partial<TriggerSaveInput>) {
  return triggerSaveNotices({
    saved: undefined,
    next: undefined,
    hasVersion: true,
    target: 'workflow',
    stored: [],
    edits: [],
    deploySchedules: false,
    ...input,
  })
}

describe('triggerSaveNotices', () => {
  it('asks before adding the node to a workflow that ran without it, naming what it replaces', () => {
    expect(
      notices({ next: configured, stored: [{ path: FETCH, source: own }], deploySchedules: true }),
    ).toEqual([{ kind: 'trigger-added', replaces: [FETCH], deploySchedules: true }])
    expect(notices({ next: plain, stored: [{ path: FETCH, source: defaultFetch }] })).toEqual([
      { kind: 'trigger-added', replaces: [], deploySchedules: false },
    ])
  })

  it('never promises to replace an entry under another name, which the save leaves alone', () => {
    expect(notices({ next: plain, stored: [{ path: 'handlers/fetch.js', source: own }] })).toEqual([
      { kind: 'trigger-added', replaces: [], deploySchedules: false },
    ])
  })

  it('says nothing on a first save', () => {
    expect(notices({ next: configured, hasVersion: false })).toEqual([])
  })

  it('asks before removing a configured node, naming entries that still import it', () => {
    expect(notices({ saved: configured, stored: [{ path: FETCH, source: ownCalling }] })).toEqual([
      {
        kind: 'trigger-removed',
        inputs: 1,
        schedules: 1,
        stillImporting: [FETCH],
        unscheduled: [],
      },
    ])
  })

  it('names a changed scheduled.ts a removal leaves with no schedule', () => {
    expect(notices({ saved: configured, stored: [{ path: SCHEDULED, source: own }] })).toEqual([
      {
        kind: 'trigger-removed',
        inputs: 1,
        schedules: 1,
        stillImporting: [],
        unscheduled: [SCHEDULED],
      },
    ])
  })

  it('lets a node with nothing set go quietly', () => {
    expect(
      notices({ saved: plain, stored: [{ path: FETCH, source: triggerFetchScaffold() }] }),
    ).toEqual([])
  })

  it.each([
    ['the node’s file becomes someone’s own', triggerFetchScaffold(), ownCalling, true],
    ['it stops calling the node', ownCalling, own, false],
    ['a missing file is written as one that bypasses the node', undefined, own, false],
  ])('asks when %s', (_name, before, after, calls) => {
    expect(
      notices({
        saved: plain,
        next: plain,
        stored: before === undefined ? [] : [{ path: FETCH, source: before }],
        edits: [{ path: FETCH, source: after }],
      }),
    ).toEqual([{ kind: 'entry-edited', path: FETCH, callsTrigger: calls }])
  })

  it.each([
    ['an edit to a file already the project’s own', ownCalling, `${ownCalling}\n// more`],
    ['an edit back to the node’s file', ownCalling, triggerFetchScaffold()],
    ['a file still the node’s own', triggerFetchScaffold(), `${triggerFetchScaffold()}\n`],
  ])('stays quiet on %s', (_name, before, after) => {
    expect(
      notices({
        saved: plain,
        next: plain,
        stored: [{ path: FETCH, source: before }],
        edits: [{ path: FETCH, source: after }],
      }),
    ).toEqual([])
  })

  it('says a deleted entry the node needs is written back', () => {
    expect(
      notices({
        saved: configured,
        next: configured,
        stored: [
          { path: FETCH, source: triggerFetchScaffold() },
          { path: SCHEDULED, source: triggerScheduledScaffold() },
        ],
        edits: [
          { path: FETCH, source: null },
          { path: SCHEDULED, source: null },
        ],
      }),
    ).toEqual([
      { kind: 'entry-restored', path: FETCH },
      { kind: 'entry-restored', path: SCHEDULED },
    ])
  })

  it('warns that a changed scheduled.ts goes idle with the last schedule', () => {
    expect(
      notices({
        saved: configured,
        next: { ...configured, schedules: [] },
        stored: [{ path: SCHEDULED, source: own }],
      }),
    ).toEqual([{ kind: 'schedule-entry-idle', path: SCHEDULED }])
  })

  it('warns that HTTP off leaves a fetch.ts that bypasses the node answering', () => {
    const { http: _http, ...off } = plain
    expect(notices({ saved: plain, next: off, stored: [{ path: FETCH, source: own }] })).toEqual([
      { kind: 'http-off-bypassed', path: FETCH },
    ])
    expect(
      notices({
        saved: plain,
        next: off,
        stored: [{ path: FETCH, source: triggerFetchScaffold() }],
      }),
    ).toEqual([])
  })
})
