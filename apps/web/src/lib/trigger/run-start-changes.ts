import { callsTrigger, triggerConfigured } from '@awaitstep/codegen'
import { HANDLER_FETCH_PATH, HANDLER_SCHEDULED_PATH, type WorkflowTrigger } from '@awaitstep/ir'

/**
 * What the unsaved Trigger node changes about how runs start, said while it
 * is pending (Save still asks before it goes). Empty when nothing ran yet or
 * nothing changes.
 */
export function runStartChanges(input: {
  saved: WorkflowTrigger | null
  next: WorkflowTrigger | null
  hasVersion: boolean
  kind: 'workflow' | 'script'
}): string[] {
  const { saved, next } = input
  if (!input.hasVersion) return []
  const runs = input.kind === 'script' ? 'calls' : 'runs'
  if (saved && !next) {
    if (!triggerConfigured(saved)) return []
    const schedules = saved.schedules?.length ?? 0
    const stop =
      schedules === 0
        ? ''
        : `, and ${schedules === 1 ? 'its schedule stops' : `its ${schedules} schedules stop`} at the next deploy`
    return [
      `Trigger removed: once saved, HTTP uses the default handler with no input checks${stop}.`,
    ]
  }
  if (!saved && next) {
    return [
      `Trigger node added: after you save, it decides how ${runs} start. Save asks before replacing entry files you changed.`,
    ]
  }
  if (!saved || !next) return []
  const lines: string[] = []
  if ((saved.schedules?.length ?? 0) > 0 && (next.schedules?.length ?? 0) === 0) {
    lines.push('All schedules removed: they stop at the next deploy.')
  }
  if (saved.http && !next.http) {
    lines.push(
      input.kind === 'script'
        ? 'HTTP turned off: after the next deploy, the node no longer answers calls.'
        : 'HTTP turned off: after the next deploy, its URL stops starting runs.',
    )
  }
  return lines
}

/** What an open entry file means for the Trigger node, said above the editor. */
export interface EntryFileNotice {
  tone: 'info' | 'warn'
  text: string
}

/**
 * The line over `handlers/fetch.ts` or `handlers/scheduled.ts` while the
 * workflow has a Trigger node: where the node runs, and a warning once the
 * file stops calling it. Null for other files.
 */
export function entryFileNotice(input: {
  path: string
  source: string
  trigger: WorkflowTrigger | null
}): EntryFileNotice | null {
  const { path, source, trigger } = input
  if (!trigger) return null
  if (path === HANDLER_FETCH_PATH) {
    return callsTrigger(source)
      ? {
          tone: 'info',
          text: 'The Trigger node answers requests here. Keep calling it so its method and input checks run.',
        }
      : {
          tone: 'warn',
          text: 'This file doesn’t call the Trigger node, so its method and input checks won’t run.',
        }
  }
  if (path === HANDLER_SCHEDULED_PATH && (trigger.schedules?.length ?? 0) > 0) {
    return callsTrigger(source)
      ? {
          tone: 'info',
          text: 'The Trigger node starts scheduled runs here. Keep calling it so their inputs are checked.',
        }
      : {
          tone: 'warn',
          text: 'This file doesn’t call the Trigger node, so scheduled runs skip its input checks.',
        }
  }
  return null
}
