import { describe, expect, it } from 'vitest'
import type { WorkflowTrigger } from '@awaitstep/ir'
import {
  entryEditsIn,
  holdsAutosave,
  mayChangeRunStart,
  noticeLines,
  replacedEntries,
  withTriggerReplace,
} from '../save-guard'

const FETCH = 'handlers/fetch.ts'
const SCHEDULED = 'handlers/scheduled.ts'
const plain: WorkflowTrigger = { inputs: [], http: { method: 'POST' } }
const draft = (source: string) => ({ source, baseHash: null })

describe('entryEditsIn', () => {
  const store = {
    drafts: { [FETCH]: draft('mine'), 'steps/a.ts': draft('x') },
    fileOps: [{ kind: 'delete' as const, id: 'd', path: SCHEDULED, hash: null }],
  }

  it.each([
    [
      'Save all',
      'all' as const,
      [
        { path: FETCH, source: 'mine' },
        { path: SCHEDULED, source: null },
      ],
    ],
    ['a save of fetch.ts', [FETCH], [{ path: FETCH, source: 'mine' }]],
    [
      'a save of the delete',
      [':delete:handlers/scheduled.ts'],
      [{ path: SCHEDULED, source: null }],
    ],
    ['a save of a step', ['steps/a.ts'], []],
  ])('takes the entry files %s writes', (_name, keys, expected) => {
    expect(entryEditsIn(keys, store)).toEqual(expected)
  })

  it('takes a new entry file with its starting text', () => {
    const created = {
      drafts: {},
      fileOps: [{ kind: 'create' as const, id: 'c', path: FETCH, source: 'start' }],
    }
    expect(entryEditsIn([FETCH], created)).toEqual([{ path: FETCH, source: 'start' }])
  })
})

describe('when to ask', () => {
  it.each([
    [
      'the same trigger, keys in another order',
      plain,
      { http: { method: 'POST' }, inputs: [] },
      [],
      true,
      false,
    ],
    ['the trigger removed', plain, null, [], true, true],
    ['an entry file edit', plain, plain, [{ path: FETCH, source: 'x' }], true, true],
    ['a first save', null, plain, [], false, false],
  ] as const)('%s', (_name, saved, next, edits, hasVersion, asks) => {
    const input = { saved, next: next as WorkflowTrigger | null, edits: [...edits], hasVersion }
    expect(mayChangeRunStart(input)).toBe(asks)
  })

  it('holds an autosave that would add, remove or change the trigger', () => {
    expect(holdsAutosave({ hasVersion: true, saved: plain, next: null })).toBe(true)
    expect(holdsAutosave({ hasVersion: true, saved: plain, next: { ...plain } })).toBe(false)
    expect(holdsAutosave({ hasVersion: false, saved: null, next: plain })).toBe(false)
  })
})

describe('noticeLines', () => {
  it('says what removing a configured node does, in plain words', () => {
    expect(
      noticeLines(
        [
          {
            kind: 'trigger-removed',
            inputs: 1,
            schedules: 2,
            stillImporting: [FETCH],
            unscheduled: ['handlers/scheduled.ts'],
          },
        ],
        'workflow',
      ),
    ).toEqual([
      'HTTP goes back to the default handler, with no input checks.',
      'Its 2 schedules stop at the next deploy.',
      'handlers/fetch.ts still imports the node, so deploys fail until you change it.',
      'handlers/scheduled.ts stays with no schedule, so deploys fail until you delete it.',
    ])
  })

  it('says a single schedule stops, in the singular', () => {
    expect(
      noticeLines(
        [{ kind: 'trigger-removed', inputs: 0, schedules: 1, stillImporting: [], unscheduled: [] }],
        'workflow',
      ),
    ).toContain('Its schedule stops at the next deploy.')
  })

  it('says a scheduled entry left without schedules stops deploys', () => {
    expect(
      noticeLines([{ kind: 'schedule-entry-idle', path: 'handlers/scheduled.ts' }], 'workflow'),
    ).toEqual([
      'handlers/scheduled.ts has no schedule left, so deploys fail until you delete it or add one.',
    ])
  })

  it('names what a new node replaces, and replaces only then', () => {
    const notices = [{ kind: 'trigger-added' as const, replaces: [FETCH], deploySchedules: true }]
    expect(noticeLines(notices, 'script')).toEqual([
      'The Trigger node takes over how calls start.',
      'handlers/fetch.ts is replaced by one that calls the node. The old one stays in version history.',
      'Schedules in the deploy settings are replaced by the node’s at the next deploy.',
    ])
    expect(replacedEntries(notices)).toEqual([FETCH])
    expect(
      replacedEntries([{ kind: 'trigger-added', replaces: [], deploySchedules: true }]),
    ).toEqual([])
  })
})

describe('withTriggerReplace', () => {
  const trigger = { id: 't', op: { kind: 'trigger' as const, trigger: plain }, label: 'Changed' }
  const posted = { ...trigger, id: 'p', postedOn: 'g1' }

  it('puts the confirmed files on the waiting trigger edit only, and takes them off on a later answer', () => {
    const marked = withTriggerReplace([posted, trigger], [FETCH])
    expect(marked).toEqual([posted, { ...trigger, replaceEntries: [FETCH] }])
    expect(withTriggerReplace(marked, [])).toEqual([posted, trigger])
  })
})
