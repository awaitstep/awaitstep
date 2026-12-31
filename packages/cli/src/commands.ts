import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { LOCAL_STATE_FILE } from '@awaitstep/ir'
import { workflowFolders, workspaceFolders } from './folders.js'
import type { Instance, PushDetail } from './instance.js'
import { fetchWorkflow, pullWorkflow, pushWorkflow } from './sync.js'
import { workflowDirChanges, type WorkflowDirChanges } from './workflow-dir.js'

/**
 * The commands, over an `Instance` and a folder. They return what happened,
 * one entry per workflow; the entry file prints it. `status` reads disk only.
 */

/** Every workflow folder under `root`, by the workflow id its `state.json` holds. */
export async function localWorkflows(root: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isFile() || entry.name !== LOCAL_STATE_FILE) continue
    const state = await readFile(join(entry.parentPath, entry.name), 'utf8')
      .then((text) => JSON.parse(text) as { workflowId?: unknown })
      .catch(() => null)
    if (typeof state?.workflowId === 'string') found.set(state.workflowId, entry.parentPath)
  }
  return found
}

export interface PullLine {
  dir: string
  outcome: 'pulled' | 'empty' | 'local-changes'
}

/** Pulls every workflow the sign-in reaches into its folder under `root`. */
export async function pullAll(
  instance: Instance,
  root: string,
  options: { force?: boolean } = {},
): Promise<PullLine[]> {
  const { places } = await instance.reach()
  const workspacesOf = new Map(
    await Promise.all(
      places
        .filter((place) => place.kind === 'project')
        .map(async (place) => [place.id, await instance.workspaces(place.id)] as const),
    ),
  )
  const known = await localWorkflows(root)
  const lines: PullLine[] = []
  for (const folder of workspaceFolders(places, workspacesOf)) {
    const workflows = await instance.workflows(folder.projectId, folder.workspaceId)
    const base = join(root, ...folder.path.split('/'))
    const here = new Map(
      [...known].flatMap(([id, dir]) =>
        dir.startsWith(base + '/') || dir.startsWith(base + '\\')
          ? [[id, dir.slice(base.length + 1)] as const]
          : [],
      ),
    )
    for (const [workflowId, name] of workflowFolders(workflows, here)) {
      const dir = known.get(workflowId) ?? join(base, name)
      const result = await pullWorkflow(instance, workflowId, dir, options)
      lines.push({ dir, outcome: result.kind })
    }
  }
  return lines
}

export interface PushLine {
  dir: string
  outcome: 'pushed' | 'nothing-to-push' | 'invalid-files' | 'moved-on' | 'refused'
  message?: string
  details?: PushDetail[]
}

/** Pushes one folder, or every workflow folder under `root` that has changes. */
export async function pushAll(
  instance: Instance,
  root: string,
  only?: string,
): Promise<PushLine[]> {
  const dirs = only ? [only] : [...(await localWorkflows(root)).values()].sort()
  const lines: PushLine[] = []
  for (const dir of dirs) {
    const result = await pushWorkflow(instance, dir)
    if (result.kind === 'nothing-to-push' && !only) continue
    lines.push({
      dir,
      outcome: result.kind,
      ...('message' in result && { message: result.message }),
      ...('details' in result && { details: result.details }),
    })
  }
  return lines
}

export interface StatusLine extends WorkflowDirChanges {
  dir: string
}

/** What changed locally since the last pull. Contacts nothing. */
export async function statusAll(root: string): Promise<StatusLine[]> {
  const lines: StatusLine[] = []
  for (const dir of [...(await localWorkflows(root)).values()].sort()) {
    const changes = await workflowDirChanges(dir)
    if (changes.changed.length + changes.added.length + changes.removed.length > 0) {
      lines.push({ dir, ...changes })
    }
  }
  return lines
}

export interface FetchLine {
  dir: string
  behind: boolean
  local: boolean
}

/** Which local workflows the instance has moved on from. Changes no file. */
export async function fetchAll(instance: Instance, root: string): Promise<FetchLine[]> {
  const lines: FetchLine[] = []
  for (const dir of [...(await localWorkflows(root)).values()].sort()) {
    lines.push({ dir, ...(await fetchWorkflow(instance, dir)) })
  }
  return lines
}
