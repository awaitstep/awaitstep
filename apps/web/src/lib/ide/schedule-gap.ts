import type { WorkflowTrigger } from '@awaitstep/ir'

/**
 * True when `handlers/scheduled.ts` exists but the Trigger node declares no
 * schedule (or there is no Trigger node). The deploy refuses exactly this,
 * so the editor says so first.
 */
export function scheduleMissing(input: {
  hasScheduledModule: boolean
  trigger: WorkflowTrigger | null
}): boolean {
  return input.hasScheduledModule && (input.trigger?.schedules?.length ?? 0) === 0
}
