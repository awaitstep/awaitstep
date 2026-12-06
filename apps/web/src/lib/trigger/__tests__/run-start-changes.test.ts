import { describe, expect, it } from 'vitest'
import { triggerFetchScaffold, triggerScheduledScaffold } from '@awaitstep/codegen'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { entryFileNotice, runStartChanges } from '../run-start-changes'

const plain: WorkflowTrigger = { inputs: [], http: { method: 'POST' } }
const configured: WorkflowTrigger = {
  inputs: [{ name: 'email', type: 'string' }],
  http: { method: 'POST' },
  schedules: ['0 9 * * *', '0 18 * * *'],
}
const own = 'export default () => new Response("x")'

describe('runStartChanges', () => {
  it.each([
    ['nothing ran yet', { saved: configured, next: null, hasVersion: false }, 0],
    ['an unconfigured node removed', { saved: plain, next: null, hasVersion: true }, 0],
    ['no change', { saved: configured, next: configured, hasVersion: true }, 0],
  ])('says nothing when %s', (_name, input, count) => {
    expect(runStartChanges({ ...input, kind: 'workflow' })).toHaveLength(count)
  })

  it('says what removing a configured node does, schedules included', () => {
    expect(
      runStartChanges({ saved: configured, next: null, hasVersion: true, kind: 'workflow' }),
    ).toEqual([
      'Trigger removed: once saved, HTTP uses the default handler with no input checks, and its 2 schedules stop at the next deploy.',
    ])
    expect(
      runStartChanges({
        saved: { ...configured, schedules: ['0 9 * * *'] },
        next: null,
        hasVersion: true,
        kind: 'workflow',
      }),
    ).toEqual([
      'Trigger removed: once saved, HTTP uses the default handler with no input checks, and its schedule stops at the next deploy.',
    ])
  })

  it('says an added node takes over how a function’s calls start', () => {
    expect(runStartChanges({ saved: null, next: plain, hasVersion: true, kind: 'script' })).toEqual(
      [
        'Trigger node added: after you save, it decides how calls start. Save asks before replacing entry files you changed.',
      ],
    )
  })

  it('says when the last schedule goes and when HTTP is turned off', () => {
    expect(
      runStartChanges({
        saved: configured,
        next: { inputs: configured.inputs },
        hasVersion: true,
        kind: 'workflow',
      }),
    ).toEqual([
      'All schedules removed: they stop at the next deploy.',
      'HTTP turned off: after the next deploy, its URL stops starting runs.',
    ])
  })
})

describe('entryFileNotice', () => {
  it.each([
    ['handlers/fetch.ts', triggerFetchScaffold(), configured, 'info'],
    ['handlers/fetch.ts', own, configured, 'warn'],
    ['handlers/scheduled.ts', triggerScheduledScaffold(), configured, 'info'],
    ['handlers/scheduled.ts', own, configured, 'warn'],
  ] as const)('%s → %s', (path, source, trigger, tone) => {
    expect(entryFileNotice({ path, source, trigger })?.tone).toBe(tone)
  })

  it.each([
    ['no trigger', 'handlers/fetch.ts', null],
    ['another file', 'lib/a.ts', configured],
    ['scheduled.ts with no schedules', 'handlers/scheduled.ts', plain],
  ])('says nothing for %s', (_name, path, trigger) => {
    expect(entryFileNotice({ path, source: own, trigger })).toBeNull()
  })
})
