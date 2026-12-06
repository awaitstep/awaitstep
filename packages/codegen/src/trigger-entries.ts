import {
  HANDLER_FETCH_PATH,
  HANDLER_SCHEDULED_PATH,
  projectHandlerModules,
  type WorkflowTrigger,
} from '@awaitstep/ir'
import { handlerModuleScaffold, type HandlerTarget } from './handlers.js'
import { triggerFetchScaffold, triggerScheduledScaffold } from './trigger-module.js'

/**
 * One change a save makes to a project's entry files. `replaces` is the stock
 * source the file must still hold for a replace or delete to happen; without
 * it the file is created, and only where none exists. `source: null` deletes.
 */
export interface EntryFileChange {
  path: string
  source: string | null
  replaces?: string
}

const sameText = (a: string, b: string) =>
  a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim()

/**
 * The entry files a project with a Trigger node holds, and what becomes of
 * them when the node goes. With a trigger, `handlers/fetch.ts` calls the
 * node's HTTP answer, and `handlers/scheduled.ts`, while there are schedules,
 * its run: one file per entry, which people and agents edit and which take
 * effect. A file still holding a stock scaffold is swapped for the one that
 * fits; a file someone changed is never touched. Without a trigger (and
 * before one ever existed) nothing here applies.
 */
export function triggerEntryChanges(input: {
  trigger: WorkflowTrigger | undefined
  /** Whether the version this save replaces had a Trigger node. */
  hadTrigger: boolean
  target: HandlerTarget
  files: readonly { path: string; source: string }[]
}): EntryFileChange[] {
  const { trigger, target, files } = input
  if (!trigger && !input.hadTrigger) return []
  const modules = projectHandlerModules(files)
  const sourceOf = (path: string) => files.find((file) => file.path === path)?.source
  const defaultFetch = handlerModuleScaffold({ kind: 'fetch', target })
  const defaultScheduled = handlerModuleScaffold({ kind: 'scheduled' })
  const changes: EntryFileChange[] = []

  // Moves a file from one stock source to another; absent, creates it when asked.
  function swap(path: string, from: string, to: string | null, createIfAbsent: boolean) {
    const current = sourceOf(path)
    if (current === undefined) {
      if (createIfAbsent && to !== null) changes.push({ path, source: to })
      return
    }
    if (sameText(current, from)) changes.push({ path, source: to, replaces: current })
  }

  // An entry in a file of another name (`handlers/fetch.js`) is the project's own.
  const fetchIsOurs = !modules.fetch || modules.fetch === HANDLER_FETCH_PATH
  const scheduledIsOurs = !modules.scheduled || modules.scheduled === HANDLER_SCHEDULED_PATH

  if (trigger) {
    if (fetchIsOurs) swap(HANDLER_FETCH_PATH, defaultFetch, triggerFetchScaffold(), true)
    if (scheduledIsOurs) {
      if ((trigger.schedules?.length ?? 0) > 0) {
        swap(HANDLER_SCHEDULED_PATH, defaultScheduled, triggerScheduledScaffold(), true)
      } else {
        swap(HANDLER_SCHEDULED_PATH, triggerScheduledScaffold(), null, false)
      }
    }
    return changes
  }

  // The node went: HTTP goes back to the default entry, and its schedule run goes.
  if (fetchIsOurs) swap(HANDLER_FETCH_PATH, triggerFetchScaffold(), defaultFetch, true)
  if (scheduledIsOurs) swap(HANDLER_SCHEDULED_PATH, triggerScheduledScaffold(), null, false)
  return changes
}
