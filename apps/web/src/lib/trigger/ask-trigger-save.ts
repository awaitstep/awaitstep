import type { TriggerSaveNotice } from '@awaitstep/codegen'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { useTriggerSaveStore } from '../../stores/trigger-save-store'
import {
  CHECK_FAILED_LINE,
  mayChangeRunStart,
  noticeLines,
  replacedEntries,
  type EntryEdit,
} from './save-guard'

export interface TriggerPreviewClient {
  previewTriggerSave(
    workflowId: string,
    body: { trigger: WorkflowTrigger | null; files: EntryEdit[] },
  ): Promise<{ notices: TriggerSaveNotice[] }>
}

/** Whether to go on with a save, and whether it replaces entry files the new node takes over. */
export interface TriggerSaveAnswer {
  proceed: boolean
  /** The entry files the confirmed save replaces; empty when none. */
  replaceEntries: string[]
}

/**
 * Asks before a save that changes how runs start: the server says what the
 * save would do, and the dialog asks when it does anything. A save that
 * touches neither the trigger nor an entry file asks nothing and sends nothing.
 */
export async function askTriggerSave(input: {
  client: TriggerPreviewClient
  workflowId: string
  kind: 'workflow' | 'script'
  saved: WorkflowTrigger | null
  next: WorkflowTrigger | null
  edits: EntryEdit[]
  hasVersion: boolean
}): Promise<TriggerSaveAnswer> {
  if (!mayChangeRunStart(input)) return { proceed: true, replaceEntries: [] }
  let notices: TriggerSaveNotice[]
  let lines: string[]
  try {
    ;({ notices } = await input.client.previewTriggerSave(input.workflowId, {
      trigger: input.next,
      files: input.edits,
    }))
    lines = noticeLines(notices, input.kind)
  } catch {
    notices = []
    lines = [CHECK_FAILED_LINE]
  }
  if (lines.length === 0) return { proceed: true, replaceEntries: [] }
  const proceed = await useTriggerSaveStore.getState().ask(lines)
  return { proceed, replaceEntries: proceed ? replacedEntries(notices) : [] }
}
