import {
  HANDLER_FETCH_PATH,
  HANDLER_SCHEDULED_PATH,
  projectHandlerModules,
  type WorkflowTrigger,
} from '@awaitstep/ir'
import { handlerModuleScaffold, type HandlerTarget } from './handlers.js'
import { triggerFetchScaffold, triggerScheduledScaffold } from './trigger-module.js'
import { callsTrigger, sameEntrySource, triggerEntryChanges } from './trigger-entries.js'

/**
 * Something a save does to how runs start, worth asking about first. The
 * dashboard shows these before it saves; an API save returns them as
 * warnings.
 */
export type TriggerSaveNotice =
  /** The node is added to a workflow that already ran without it. */
  | {
      kind: 'trigger-added'
      /** Entry files someone changed that the node's own replace. */
      replaces: string[]
      /** Schedules kept in the deploy settings, which the node's replace at the next deploy. */
      deploySchedules: boolean
    }
  /** A node with inputs, schedules or HTTP settings is removed. */
  | {
      kind: 'trigger-removed'
      inputs: number
      schedules: number
      /** Changed entry files that still import the node: deploys refuse them until they don't. */
      stillImporting: string[]
      /** A changed `handlers/scheduled.ts` left with no schedule: deploys refuse it until it goes. */
      unscheduled: string[]
    }
  /** An entry file stops being the node's own, or stops calling the node. */
  | { kind: 'entry-edited'; path: string; callsTrigger: boolean }
  /** An entry file the node needs is deleted: the save writes it back. */
  | { kind: 'entry-restored'; path: string }
  /** The last schedule goes, but a changed `handlers/scheduled.ts` stays: deploys refuse it until it goes or a schedule comes back. */
  | { kind: 'schedule-entry-idle'; path: string }
  /** HTTP is off, but the project's own `handlers/fetch.ts` still answers requests. */
  | { kind: 'http-off-bypassed'; path: string }

export interface TriggerSaveInput {
  /** The node in the version this save replaces. */
  saved: WorkflowTrigger | undefined
  /** The node this save writes. */
  next: WorkflowTrigger | undefined
  /** Whether the workflow has a saved version (a first save changes nothing that ran). */
  hasVersion: boolean
  target: HandlerTarget
  /** The project's stored files. */
  stored: readonly { path: string; source: string }[]
  /** Entry-file changes this same save writes; `null` deletes. */
  edits: readonly { path: string; source: string | null }[]
  deploySchedules: boolean
}

const scheduleCount = (trigger: WorkflowTrigger | undefined) => trigger?.schedules?.length ?? 0

/** Whether a node does anything a default one doesn't: inputs, schedules, or other HTTP settings. */
export function triggerConfigured(trigger: WorkflowTrigger): boolean {
  return trigger.inputs.length > 0 || scheduleCount(trigger) > 0 || trigger.http?.method !== 'POST'
}

/**
 * What a save does to how runs start, from the node before and after and
 * the project's entry files: the questions to ask before saving.
 */
export function triggerSaveNotices(input: TriggerSaveInput): TriggerSaveNotice[] {
  const { saved, next, target } = input
  const after = new Map(input.stored.map((file) => [file.path, file.source]))
  for (const edit of input.edits) {
    if (edit.source === null) after.delete(edit.path)
    else after.set(edit.path, edit.source)
  }
  const stock = [
    handlerModuleScaffold({ kind: 'fetch', target }),
    handlerModuleScaffold({ kind: 'scheduled' }),
    triggerFetchScaffold(),
    triggerScheduledScaffold(),
  ]
  const isStock = (source: string) => stock.some((scaffold) => sameEntrySource(source, scaffold))
  const changed = (path: string) => {
    const source = after.get(path)
    return source !== undefined && !isStock(source) ? source : undefined
  }
  const modules = projectHandlerModules([...after].map(([path, source]) => ({ path, source })))
  const fetchPath = modules.fetch ?? HANDLER_FETCH_PATH
  const scheduledPath = modules.scheduled ?? HANDLER_SCHEDULED_PATH
  const notices: TriggerSaveNotice[] = []

  if (!saved && next) {
    if (!input.hasVersion) return notices
    // Exactly what the confirmed save would replace: the planner's own answer.
    const files = [...after].map(([path, source]) => ({ path, source }))
    const plan = (replacePaths: readonly string[]) =>
      triggerEntryChanges({ trigger: next, hadTrigger: false, target, files, replacePaths })
    const plain = new Set(plan([]).map((change) => change.path))
    // A file this same save writes is the person's latest word: never replaced.
    const editing = new Set(input.edits.map((edit) => edit.path))
    const replaces = plan([HANDLER_FETCH_PATH, HANDLER_SCHEDULED_PATH])
      .filter(
        (change) =>
          change.replaces !== undefined && !plain.has(change.path) && !editing.has(change.path),
      )
      .map((change) => change.path)
    notices.push({ kind: 'trigger-added', replaces, deploySchedules: input.deploySchedules })
    return notices
  }

  if (saved && !next) {
    if (!triggerConfigured(saved)) return notices
    const stillImporting = [fetchPath, scheduledPath].filter((path) => {
      const source = changed(path)
      return source !== undefined && callsTrigger(source)
    })
    const scheduledSource = changed(scheduledPath)
    const unscheduled =
      scheduledSource !== undefined && !callsTrigger(scheduledSource) ? [scheduledPath] : []
    notices.push({
      kind: 'trigger-removed',
      inputs: saved.inputs.length,
      schedules: scheduleCount(saved),
      stillImporting,
      unscheduled,
    })
    return notices
  }

  if (!next) return notices

  const needed = [fetchPath, ...(scheduleCount(next) > 0 ? [scheduledPath] : [])]
  for (const edit of input.edits) {
    if (edit.path !== fetchPath && edit.path !== scheduledPath) continue
    if (edit.source === null) {
      if (needed.includes(edit.path)) notices.push({ kind: 'entry-restored', path: edit.path })
      continue
    }
    const before = input.stored.find((file) => file.path === edit.path)?.source
    const wasOurs = before === undefined || isStock(before)
    const calledBefore = before === undefined || callsTrigger(before)
    const calls = callsTrigger(edit.source)
    // Asked once when a file becomes someone's own, and whenever it stops
    // calling the node; later edits to a file already theirs are not.
    if (isStock(edit.source)) continue
    if (wasOurs || (calledBefore && !calls)) {
      notices.push({ kind: 'entry-edited', path: edit.path, callsTrigger: calls })
    }
  }

  if (scheduleCount(saved) > 0 && scheduleCount(next) === 0 && changed(scheduledPath)) {
    notices.push({ kind: 'schedule-entry-idle', path: scheduledPath })
  }

  const fetchSource = changed(fetchPath)
  if (saved?.http && !next.http && fetchSource !== undefined && !callsTrigger(fetchSource)) {
    notices.push({ kind: 'http-off-bypassed', path: fetchPath })
  }
  return notices
}
