import { triggerSaveNotices, type TriggerSaveNotice } from '@awaitstep/codegen'
import type { WorkflowTrigger } from '@awaitstep/ir'
import type { DatabaseAdapter } from '@awaitstep/db'
import { providerCapabilities } from './provider-registry.js'

/** Whether any account still keeps schedules in this workflow's deploy settings. */
export async function hasDeploySchedules(
  db: DatabaseAdapter,
  workflowId: string,
): Promise<boolean> {
  const keys = [
    ...new Set(
      providerCapabilities().flatMap((capabilities) =>
        capabilities.scheduleConfigKey ? [capabilities.scheduleConfigKey] : [],
      ),
    ),
  ]
  // One statement whatever the number of providers that keep schedules there.
  return db.hasDeploySettingList(workflowId, keys)
}

/**
 * What saving `next` over the stored version does to how runs start, for the
 * dashboard to ask about before it saves and for an API save to return.
 */
export async function triggerNoticesFor(input: {
  db: DatabaseAdapter
  workflowId: string
  kind: 'workflow' | 'script'
  saved: WorkflowTrigger | undefined
  next: WorkflowTrigger | undefined
  hasVersion: boolean
  stored: readonly { path: string; source: string }[]
  edits?: readonly { path: string; source: string | null }[]
  /** Already read, when the caller could read it alongside its own reads. */
  deploySchedules?: boolean
}): Promise<TriggerSaveNotice[]> {
  const adding = !input.saved && !!input.next && input.hasVersion
  const deploySchedules =
    input.deploySchedules ?? (adding ? await hasDeploySchedules(input.db, input.workflowId) : false)
  return triggerSaveNotices({
    saved: input.saved,
    next: input.next,
    hasVersion: input.hasVersion,
    target: input.kind,
    stored: input.stored,
    edits: input.edits ?? [],
    deploySchedules,
  })
}
