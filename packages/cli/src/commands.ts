import { readFile, readdir } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { LOCAL_STATE_FILE, type NodeDefinition } from '@awaitstep/ir'
import { checkWorkflowFiles, type CheckFinding } from './check.js'
import { workflowFolders, workspaceFolders } from './folders.js'
import { pickedPlaces } from './projects-pick.js'
import type { Instance, PushDetail } from './instance.js'
import { fetchWorkflow, pullWorkflow, pushWorkflow } from './sync.js'
import { bringLibrary, type BroughtLibrary } from './library.js'
import {
  anyChange,
  readWorkflowDir,
  refuseLinks,
  workflowDirChanges,
  type WorkflowDirChanges,
} from './workflow-dir.js'
import type { Step } from './progress.js'

/**
 * The commands, over an `Instance` and a folder. They return what happened,
 * one entry per workflow; the entry file prints it. `status` reads disk only.
 * One folder's failure is its own line: the others still go ahead.
 */

const why = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A folder holding a `state.json`, and the workflow id in it when it can be read. */
export interface LocalWorkflow {
  dir: string
  workflowId: string | null
}

/** Every workflow folder under `root`, in path order. Links are not entered. */
export async function localWorkflows(root: string): Promise<LocalWorkflow[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
  const found: LocalWorkflow[] = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.name !== LOCAL_STATE_FILE) continue
    const state = await readFile(join(entry.parentPath, entry.name), 'utf8')
      .then((text) => JSON.parse(text) as { workflowId?: unknown })
      .catch(() => null)
    found.push({
      dir: entry.parentPath,
      workflowId: typeof state?.workflowId === 'string' ? state.workflowId : null,
    })
  }
  return found.sort((a, b) => a.dir.localeCompare(b.dir))
}

export interface PullLine {
  dir: string
  outcome: 'pulled' | 'empty' | 'local-changes' | 'no-state' | 'name-taken' | 'failed'
  message?: string
}

/** Told what the command is doing now, before each call that can take a while. */
export type OnStep = (step: Step) => void

export interface PullReport {
  lines: PullLine[]
  /** The sign-in reaches no project or workspace, so there is nothing to pull. */
  nowhere: boolean
}

/** Pulls every workflow the sign-in reaches into its folder under `root`. */
export async function pullAll(
  instance: Instance,
  root: string,
  options: {
    force?: boolean
    projects?: readonly string[]
    onStep?: OnStep
    /** What each folder's graph file names as its `$schema`, if anything. */
    schemaFor?: (dir: string) => string | undefined
  } = {},
): Promise<PullReport> {
  options.onStep?.({ doing: 'reading' })
  const places = pickedPlaces((await instance.reach()).places, options.projects)
  const workspacesOf = new Map(
    await Promise.all(
      places
        .filter((place) => place.kind === 'project')
        .map(async (place) => [place.id, await instance.workspaces(place.id)] as const),
    ),
  )
  const known = new Map<string, string>()
  for (const local of await localWorkflows(root)) {
    // A copied folder holds the same workflow twice: the first by path is the workflow's.
    if (local.workflowId && !known.has(local.workflowId)) known.set(local.workflowId, local.dir)
  }
  const folders = workspaceFolders(places, workspacesOf)
  const lines: PullLine[] = []
  let at = 0
  for (const folder of folders) {
    options.onStep?.({ doing: 'listing', path: folder.path })
    const workflows = await instance.workflows(folder.projectId, folder.workspaceId)
    const base = join(root, ...folder.path.split('/'))
    const here = new Map(
      [...known].flatMap(([id, dir]) =>
        dir.startsWith(base + sep) ? [[id, dir.slice(base.length + 1)] as const] : [],
      ),
    )
    for (const [workflowId, name] of workflowFolders(workflows, here)) {
      const dir = known.get(workflowId) ?? join(base, name)
      at += 1
      options.onStep?.({ doing: 'pulling', dir, at })
      try {
        await refuseLinks(root, dir)
        const result = await pullWorkflow(instance, workflowId, dir, {
          ...(options.force && { force: true }),
          projectId: folder.projectId,
          ...(options.schemaFor?.(dir) && { schema: options.schemaFor(dir) }),
        })
        lines.push({
          dir,
          outcome: result.kind,
          ...(result.kind === 'name-taken' && { message: result.path }),
        })
      } catch (error) {
        lines.push({ dir, outcome: 'failed', message: why(error) })
      }
    }
  }
  return { lines, nowhere: folders.length === 0 }
}

export interface PushLine {
  dir: string
  outcome:
    'pushed' | 'nothing-to-push' | 'invalid-files' | 'moved-on' | 'refused' | 'partly' | 'failed'
  message?: string
  details?: PushDetail[]
  landed?: string[]
  /** Files in the folder that were not sent, because the instance can't keep them. */
  ignored?: string[]
  /** Files under `modules/` that are the person's own or a changed Library copy: never sent. */
  copies?: string[]
  /** Files in `nodes/` that the graph file doesn't list: not sent. */
  unlisted?: string[]
}

/** Pushes one folder, or every workflow folder under `root` that has changes. */
export async function pushAll(
  instance: Instance,
  root: string,
  only?: string,
  onStep?: OnStep,
): Promise<PushLine[]> {
  const dirs = only ? [only] : (await localWorkflows(root)).map((local) => local.dir)
  const lines: PushLine[] = []
  for (const [index, dir] of dirs.entries()) {
    onStep?.({ doing: 'pushing', dir, at: index + 1, of: dirs.length })
    try {
      await refuseLinks(root, dir)
      const result = await pushWorkflow(instance, dir)
      const left = await workflowDirChanges(dir)
      const copies = left.copies ?? []
      const unlisted = left.unlisted ?? []
      if (
        result.kind === 'nothing-to-push' &&
        !only &&
        copies.length === 0 &&
        unlisted.length === 0
      ) {
        continue
      }
      const ignored = result.kind === 'pushed' ? left.ignored : []
      lines.push({
        dir,
        outcome: result.kind,
        ...('message' in result && { message: result.message }),
        ...('details' in result && { details: result.details }),
        ...('landed' in result && { landed: result.landed }),
        ...(ignored?.length && { ignored }),
        ...(copies.length > 0 && { copies }),
        ...(unlisted.length > 0 && { unlisted }),
      })
    } catch (error) {
      lines.push({ dir, outcome: 'failed', message: why(error) })
    }
  }
  return lines
}

export interface CheckLine {
  dir: string
  findings: CheckFinding[]
  /** Why the folder could not be read. */
  problem?: string
}

/** Checks the local workflows (or one folder) with the instance's own rules. Contacts nothing. */
export async function checkAll(
  root: string,
  definitions: readonly NodeDefinition[],
  only?: string,
): Promise<CheckLine[]> {
  const known = new Map(definitions.map((definition) => [definition.id, definition]))
  // A folder that is no workflow's own is checked for the workflows inside it.
  const inside = (await localWorkflows(only ?? root)).map((local) => local.dir)
  if (only && inside.length === 0) {
    return [{ dir: only, findings: [], problem: 'No pulled workflow in this folder.' }]
  }
  const dirs = only && inside.includes(only) ? [only] : inside
  const lines: CheckLine[] = []
  for (const dir of dirs) {
    try {
      await refuseLinks(root, dir)
      const { files, texts, unlisted } = await readWorkflowDir(dir)
      lines.push({ dir, findings: checkWorkflowFiles(files, texts, known, unlisted) })
    } catch (error) {
      lines.push({ dir, findings: [], problem: why(error) })
    }
  }
  return lines
}

export interface StatusLine extends WorkflowDirChanges {
  dir: string
  /** Why the folder could not be compared. */
  problem?: string
}

/** What changed locally since the last pull. Contacts nothing. */
export async function statusAll(root: string): Promise<StatusLine[]> {
  const lines: StatusLine[] = []
  for (const { dir } of await localWorkflows(root)) {
    try {
      await refuseLinks(root, dir)
      const changes = await workflowDirChanges(dir)
      if (
        anyChange(changes) ||
        changes.ignored?.length ||
        changes.copies?.length ||
        changes.unlisted?.length
      ) {
        lines.push({ dir, ...changes })
      }
    } catch (error) {
      lines.push({ dir, changed: [], added: [], removed: [], problem: why(error) })
    }
  }
  return lines
}

export interface FetchLine {
  dir: string
  behind: boolean
  local: boolean
  /** Why the instance could not be asked about this one (deleted there, out of reach). */
  problem?: string
}

export interface LibraryLine extends BroughtLibrary {
  dir: string
}

/**
 * Brings what each given workflow folder uses from the Library: the modules
 * its code imports and the custom nodes on its canvas. A folder it fails for
 * gets a note; the workflow's own files are never touched.
 */
export async function bringLibraryAll(
  instance: Instance,
  root: string,
  configDir: string,
  dirs: readonly string[],
  options: { force?: boolean } = {},
): Promise<LibraryLine[]> {
  const lines: LibraryLine[] = []
  for (const dir of dirs) {
    try {
      await refuseLinks(root, dir)
      const brought = await bringLibrary(instance, dir, configDir, options)
      if (brought.modules.length + brought.nodes.length + brought.notes.length > 0) {
        lines.push({ dir, ...brought })
      }
    } catch (error) {
      lines.push({ dir, modules: [], nodes: [], notes: [why(error)] })
    }
  }
  return lines
}

/** Which local workflows the instance has moved on from. Changes none of their files. */
export async function fetchAll(
  instance: Instance,
  root: string,
  onStep?: OnStep,
): Promise<FetchLine[]> {
  const lines: FetchLine[] = []
  const locals = await localWorkflows(root)
  for (const [index, { dir }] of locals.entries()) {
    onStep?.({ doing: 'checking', dir, at: index + 1, of: locals.length })
    try {
      await refuseLinks(root, dir)
      lines.push({ dir, ...(await fetchWorkflow(instance, dir)) })
    } catch (error) {
      lines.push({ dir, behind: false, local: false, problem: why(error) })
    }
  }
  return lines
}
