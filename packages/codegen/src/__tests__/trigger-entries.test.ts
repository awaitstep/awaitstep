import { describe, expect, it } from 'vitest'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { handlerModuleScaffold } from '../handlers.js'
import { callsTrigger, triggerEntryChanges } from '../trigger-entries.js'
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

describe('triggerEntryChanges with a confirmed replace', () => {
  const own = 'export default () => new Response("mine")'
  const replace = (trigger: WorkflowTrigger, files: { path: string; source: string }[]) =>
    triggerEntryChanges({
      trigger,
      hadTrigger: false,
      target: 'workflow',
      files,
      replacePaths: [FETCH, SCHEDULED],
    })

  it('replaces changed entries that bypass the node when it is added', () => {
    expect(
      replace(scheduled, [
        { path: FETCH, source: own },
        { path: SCHEDULED, source: own },
      ]),
    ).toEqual([
      { path: FETCH, source: triggerFetchScaffold(), replaces: own },
      { path: SCHEDULED, source: triggerScheduledScaffold(), replaces: own },
    ])
  })

  it('replaces only the paths named', () => {
    expect(
      triggerEntryChanges({
        trigger: scheduled,
        hadTrigger: false,
        target: 'workflow',
        files: [
          { path: FETCH, source: own },
          { path: SCHEDULED, source: own },
        ],
        replacePaths: [SCHEDULED],
      }),
    ).toEqual([{ path: SCHEDULED, source: triggerScheduledScaffold(), replaces: own }])
  })

  it('keeps a changed entry that already calls the node, and replaces nothing once it existed', () => {
    const calling = `import { httpTrigger } from "#awaitstep/trigger";\n${own}`
    expect(replace(http, [{ path: FETCH, source: calling }])).toEqual([])
    expect(
      triggerEntryChanges({
        trigger: http,
        hadTrigger: true,
        target: 'workflow',
        files: [{ path: FETCH, source: own }],
        replacePaths: [FETCH],
      }),
    ).toEqual([])
  })
})

describe('callsTrigger', () => {
  const spec = '"#awaitstep/trigger"'
  it.each([
    [`import { httpTrigger } from ${spec}`, true],
    [`import * as trigger from ${spec}`, true],
    [`export { httpTrigger } from ${spec}`, true],
    [`import { type X, httpTrigger } from ${spec}`, true],
    [`const t = await import(${spec})`, true],
    [`import ${spec}`, true],
    [`import type { TriggerInputs } from ${spec}`, false],
    [`export type { TriggerInputs } from ${spec}`, false],
    [`// import { httpTrigger } from ${spec}`, false],
    [`/* import { httpTrigger } from ${spec} */`, false],
    ['export default () => new Response("hi")', false],
    [`const u = "http://a"\nimport { httpTrigger } from ${spec}`, true],
    [`const s = "import { httpTrigger } from '#awaitstep/trigger'"`, false],
    [`import type {\n  A,\n} from ${spec}\nimport { httpTrigger } from ${spec}`, true],
  ])('%s → %s', (source, expected) => {
    expect(callsTrigger(source)).toBe(expected)
  })

  // Sources are untrusted and up to the project-file cap (512,000 characters).
  it.each([
    ['newlines', '\n'.repeat(512_000) + '#awaitstep/trigger'],
    ['repeated imports', '\nimport '.repeat(64_000) + '#awaitstep/trigger'],
    ['unclosed comments', '/* x '.repeat(102_400) + '#awaitstep/trigger'],
    ['unclosed strings', '"x\n'.repeat(170_000) + '#awaitstep/trigger'],
  ])('reads %s in linear time', (_name, source) => {
    const started = performance.now()
    callsTrigger(source)
    // A fraction of this on a laptop; a shared CI runner takes several times that.
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})
