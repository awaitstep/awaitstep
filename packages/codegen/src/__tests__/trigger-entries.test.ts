import { describe, expect, it } from 'vitest'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { handlerModuleScaffold } from '../handlers.js'
import { triggerEntryChanges } from '../trigger-entries.js'
import { triggerFetchScaffold, triggerScheduledScaffold } from '../trigger-module.js'

const http: WorkflowTrigger = { inputs: [], http: { method: 'POST' } }
const scheduled: WorkflowTrigger = { ...http, schedules: ['0 9 * * *'] }
const FETCH = 'handlers/fetch.ts'
const SCHEDULED = 'handlers/scheduled.ts'
const defaultFetch = handlerModuleScaffold({ kind: 'fetch', target: 'workflow' })

function changes(
  trigger: WorkflowTrigger | undefined,
  files: { path: string; source: string }[],
  hadTrigger = false,
) {
  return triggerEntryChanges({ trigger, hadTrigger, target: 'workflow', files })
}

describe('triggerEntryChanges', () => {
  it('creates the trigger entries a project lacks', () => {
    expect(changes(scheduled, [])).toEqual([
      { path: FETCH, source: triggerFetchScaffold() },
      { path: SCHEDULED, source: triggerScheduledScaffold() },
    ])
  })

  it('makes no scheduled entry while the node has no schedules', () => {
    expect(changes(http, []).map((change) => change.path)).toEqual([FETCH])
  })

  it('swaps an untouched default fetch.ts for the trigger one', () => {
    expect(changes(http, [{ path: FETCH, source: `${defaultFetch}\n` }])).toEqual([
      { path: FETCH, source: triggerFetchScaffold(), replaces: `${defaultFetch}\n` },
    ])
  })

  it('leaves a fetch.ts someone changed, and one already calling the trigger', () => {
    expect(changes(http, [{ path: FETCH, source: 'export default () => new Response()' }])).toEqual(
      [],
    )
    expect(changes(http, [{ path: FETCH, source: triggerFetchScaffold() }])).toEqual([])
  })

  it('leaves an entry the project keeps under another name', () => {
    expect(changes(http, [{ path: 'handlers/fetch.js', source: '' }])).toEqual([])
  })

  it('deletes an untouched scheduled entry once the schedules are gone', () => {
    const files = [
      { path: FETCH, source: triggerFetchScaffold() },
      { path: SCHEDULED, source: triggerScheduledScaffold() },
    ]
    expect(changes(http, files)).toEqual([
      { path: SCHEDULED, source: null, replaces: triggerScheduledScaffold() },
    ])
  })

  it('hands HTTP back to the default entry when the node goes, keeping changed files', () => {
    const files = [
      { path: FETCH, source: triggerFetchScaffold() },
      { path: SCHEDULED, source: '// mine' },
    ]
    expect(changes(undefined, files, true)).toEqual([
      { path: FETCH, source: defaultFetch, replaces: triggerFetchScaffold() },
    ])
    expect(changes(undefined, [], true)).toEqual([{ path: FETCH, source: defaultFetch }])
  })

  it('does nothing for a project that never had a trigger', () => {
    expect(changes(undefined, [])).toEqual([])
  })
})
