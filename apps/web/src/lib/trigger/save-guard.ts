import type { TriggerSaveNotice } from '@awaitstep/codegen'
import { HANDLER_FETCH_PATH, HANDLER_SCHEDULED_PATH, type WorkflowTrigger } from '@awaitstep/ir'
import type { Drafts } from '../ide/drafts'
import { deleteKey, type PendingFileOp } from '../ide/file-ops'
import type { PendingGraphOp } from '../ide/graph-ops'
import { sameTrigger } from './trigger-edit'

/** A change a save writes to an entry file; `null` deletes it. */
export interface EntryEdit {
  path: string
  source: string | null
}

const ENTRY_PATHS = [HANDLER_FETCH_PATH, HANDLER_SCHEDULED_PATH]

/**
 * The entry-file changes among what a Code save writes: drafts, new files
 * and deletes of `handlers/fetch.ts` and `handlers/scheduled.ts`. `keys` are
 * the save's paths (and delete keys); `'all'` is Save all.
 */
export function entryEditsIn(
  keys: readonly string[] | 'all',
  store: { drafts: Drafts; fileOps: readonly PendingFileOp[] },
): EntryEdit[] {
  const saving = (key: string) => keys === 'all' || keys.includes(key)
  const edits: EntryEdit[] = []
  for (const path of ENTRY_PATHS) {
    const deleted = store.fileOps.some((op) => op.kind === 'delete' && op.path === path)
    if (deleted && saving(deleteKey(path))) {
      edits.push({ path, source: null })
      continue
    }
    if (!saving(path)) continue
    const draft = store.drafts[path]?.source
    const created = store.fileOps.find((op) => op.kind === 'create' && op.path === path)
    const source = draft ?? (created?.kind === 'create' ? created.source : undefined)
    if (source !== undefined) edits.push({ path, source })
  }
  return edits
}

/** Whether a save could change how runs start, so it is worth asking the server. */
export function mayChangeRunStart(input: {
  saved: WorkflowTrigger | null
  next: WorkflowTrigger | null
  edits: readonly EntryEdit[]
  hasVersion: boolean
}): boolean {
  if (!input.hasVersion) return false
  return !sameTrigger(input.saved, input.next) || input.edits.length > 0
}

/** Whether an autosave waits for Save: it never adds, removes or changes the Trigger node unseen. */
export function holdsAutosave(input: {
  hasVersion: boolean
  saved: WorkflowTrigger | null
  next: WorkflowTrigger | null
}): boolean {
  return input.hasVersion && !sameTrigger(input.saved, input.next)
}

/** The entry files a confirmed save replaces as a new node takes over: exactly those the dialog named. */
export function replacedEntries(notices: readonly TriggerSaveNotice[]): string[] {
  return notices.flatMap((notice) => (notice.kind === 'trigger-added' ? notice.replaces : []))
}

/** One short line per notice, for the dialog. */
export function noticeLines(
  notices: readonly TriggerSaveNotice[],
  kind: 'workflow' | 'script',
): string[] {
  const runs = kind === 'script' ? 'calls' : 'runs'
  return notices.flatMap((notice): string[] => {
    switch (notice.kind) {
      case 'trigger-added':
        return [
          `The Trigger node takes over how ${runs} start.`,
          ...notice.replaces.map(
            (path) =>
              `${path} is replaced by one that calls the node. The old one stays in version history.`,
          ),
          ...(notice.deploySchedules
            ? ['Schedules in the deploy settings are replaced by the node’s at the next deploy.']
            : []),
        ]
      case 'trigger-removed':
        return [
          'HTTP goes back to the default handler, with no input checks.',
          ...(notice.schedules > 0
            ? [
                notice.schedules === 1
                  ? 'Its schedule stops at the next deploy.'
                  : `Its ${notice.schedules} schedules stop at the next deploy.`,
              ]
            : []),
          ...notice.stillImporting.map(
            (path) => `${path} still imports the node, so deploys fail until you change it.`,
          ),
          ...notice.unscheduled.map(
            (path) => `${path} stays with no schedule, so deploys fail until you delete it.`,
          ),
        ]
      case 'entry-edited':
        return [
          notice.callsTrigger
            ? `${notice.path} becomes your own code. It still calls the node, so its checks run.`
            : `${notice.path} no longer calls the node, so its method and input checks won’t run.`,
        ]
      case 'entry-restored':
        return [`The Trigger node needs ${notice.path}, so saving writes it back.`]
      case 'schedule-entry-idle':
        return [
          `${notice.path} has no schedule left, so deploys fail until you delete it or add one.`,
        ]
      case 'http-off-bypassed':
        return [`HTTP is off, but your ${notice.path} still answers requests.`]
    }
  })
}

/** Said when the check itself failed: the save can still go ahead. */
export const CHECK_FAILED_LINE = 'Couldn’t check what this save changes about how runs start.'

/**
 * Records the answer on the waiting trigger edits, so the save that posts
 * them, and only that one, carries the confirmed replace.
 */
export function withTriggerReplace(
  ops: readonly PendingGraphOp[],
  replaceEntries: string[],
): PendingGraphOp[] {
  return ops.map((entry) => {
    if (entry.op.kind !== 'trigger' || entry.postedOn !== undefined || entry.saving) return entry
    if (replaceEntries.length > 0) return { ...entry, replaceEntries }
    const { replaceEntries: _was, ...rest } = entry
    return rest
  })
}
