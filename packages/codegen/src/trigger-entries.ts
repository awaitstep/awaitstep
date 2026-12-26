import {
  HANDLER_FETCH_PATH,
  HANDLER_SCHEDULED_PATH,
  handlerSuppliesParams,
  PROJECT_HANDLERS_PATH,
  projectHandlerModules,
  validateInputs,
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

/** Whether two sources are the same text, line endings and edge whitespace aside. */
export const sameEntrySource = (a: string, b: string) =>
  a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim()

const TRIGGER_MODULE = '#awaitstep/trigger'

const isWordChar = (char: string) => /[\w$]/.test(char)

/**
 * Whether a source imports the Trigger node's module, `#awaitstep/trigger`,
 * as a value: `import … from`, `export … from`, a bare `import`, or
 * `import()`. A type-only import or export, or one in a comment, doesn't
 * count. One pass over the text, no backtracking: sources are untrusted and
 * up to the project-file cap.
 */
export function callsTrigger(source: string): boolean {
  if (!source.includes(TRIGGER_MODULE)) return false
  // The last tokens read (words and punctuation; strings as `"…"`), and
  // whether the statement in hand began `import type` / `export type`.
  let previous = ''
  let beforePrevious = ''
  let statementTypeOnly = false
  let statementKeyword = false
  const push = (token: string) => {
    if (statementKeyword && token !== '') {
      statementTypeOnly = token === 'type'
      statementKeyword = false
    }
    beforePrevious = previous
    previous = token
  }
  let i = 0
  const length = source.length
  while (i < length) {
    const char = source[i]!
    const next = source[i + 1]
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', i + 2)
      i = end === -1 ? length : end + 1
      continue
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end === -1 ? length : end + 2
      continue
    }
    if (char === '"' || char === "'" || char === '`') {
      let j = i + 1
      while (j < length && source[j] !== char && (char === '`' || source[j] !== '\n')) {
        j += source[j] === '\\' ? 2 : 1
      }
      const value = source.slice(i + 1, Math.min(j, length))
      if (value === TRIGGER_MODULE && char !== '`') {
        if (previous === 'from' && !statementTypeOnly) return true
        if (previous === 'import') return true
        if (previous === '(' && beforePrevious === 'import') return true
      }
      push('"')
      i = j + 1
      continue
    }
    if (isWordChar(char)) {
      let j = i + 1
      while (j < length && isWordChar(source[j]!)) j++
      const word = source.slice(i, j)
      const keyword = (word === 'import' || word === 'export') && previous !== '.'
      push(word)
      if (keyword) {
        statementKeyword = true
        statementTypeOnly = false
      }
      i = j
      continue
    }
    if (char === ';') statementTypeOnly = false
    if (!/\s/.test(char)) push(char)
    i++
  }
  return false
}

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
  /**
   * When the node is added, these entry files are replaced even where someone
   * changed them, unless they already call it (the save was confirmed); the
   * old ones stay in the version history.
   */
  replacePaths?: readonly string[]
}): EntryFileChange[] {
  const { trigger, target, files } = input
  const replacing = (path: string) =>
    !!trigger && !input.hadTrigger && (input.replacePaths ?? []).includes(path)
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
    if (sameEntrySource(current, from)) changes.push({ path, source: to, replaces: current })
    else if (replacing(path) && to !== null && !callsTrigger(current)) {
      changes.push({ path, source: to, replaces: current })
    }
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

/**
 * Why a schedule that leaves its inputs to the handler cannot run, or null:
 * no `handlers/scheduled.ts`, or one still holding a stock text. The Trigger
 * node's starts each run with the schedule's own (absent) params, which is
 * enough only when no input is required; the plain one starts nothing.
 */
export function handlerScheduleProblem(
  trigger: WorkflowTrigger | undefined,
  files: readonly { path: string; source: string }[],
): { path: string; message: string } | null {
  if (!trigger?.schedules?.some(handlerSuppliesParams)) return null
  const path = projectHandlerModules(files).scheduled
  if (path === undefined) {
    // The two can't coexist, so adding the module would be refused.
    if (files.some((file) => file.path === PROJECT_HANDLERS_PATH)) {
      return {
        path: PROJECT_HANDLERS_PATH,
        message: `A schedule takes its inputs from the handler, which needs ${HANDLER_SCHEDULED_PATH}. Convert ${PROJECT_HANDLERS_PATH} to handler modules first, or give the schedule its inputs.`,
      }
    }
    return {
      path: HANDLER_SCHEDULED_PATH,
      message: `A schedule takes its inputs from the handler, but there is no ${HANDLER_SCHEDULED_PATH}. Add one that starts each run, or give the schedule its inputs.`,
    }
  }
  const source = files.find((file) => file.path === path)?.source ?? ''
  const startsNothing = sameEntrySource(source, handlerModuleScaffold({ kind: 'scheduled' }))
  const startsWithoutInputs =
    sameEntrySource(source, triggerScheduledScaffold()) &&
    !validateInputs(trigger.inputs, undefined).ok
  if (!startsNothing && !startsWithoutInputs) return null
  return {
    path,
    message: `A schedule takes its inputs from the handler, but ${path} doesn't supply any yet. Call runTrigger(env, { … }) there with each run's inputs, or give the schedule its inputs.`,
  }
}
