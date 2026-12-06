import { describe, expect, it } from 'vitest'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { scheduleMissing } from '../ide/schedule-gap'

describe('scheduleMissing', () => {
  it.each([
    ['no scheduled handler', false, { inputs: [] }, false],
    ['a scheduled handler and no Trigger node', true, null, true],
    ['a scheduled handler and a trigger with no schedule', true, { inputs: [] }, true],
    [
      'a scheduled handler and a scheduled trigger',
      true,
      { inputs: [], schedules: ['0 9 * * *'] },
      false,
    ],
  ] as [string, boolean, WorkflowTrigger | null, boolean][])(
    'with %s: %s',
    (_name, hasScheduledModule, trigger, missing) => {
      expect(scheduleMissing({ hasScheduledModule, trigger })).toBe(missing)
    },
  )
})
