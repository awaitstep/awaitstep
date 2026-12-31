import { fromLocalFiles, toLocalFiles } from '@awaitstep/ir'
import type { Instance, PushDetail } from './instance.js'
import {
  readWorkflowDir,
  workflowDirChanges,
  writeWorkflowDir,
  type WorkflowDirChanges,
} from './workflow-dir.js'

/** Pulling and pushing one workflow folder. The only code here that contacts the instance. */

const anyChange = (changes: WorkflowDirChanges) =>
  changes.changed.length + changes.added.length + changes.removed.length > 0

export type PullResult =
  | { kind: 'pulled'; graphHash: string }
  | { kind: 'empty' }
  /** The folder has edits a pull would overwrite; `force` pulls anyway. */
  | { kind: 'local-changes'; changes: WorkflowDirChanges }

export async function pullWorkflow(
  instance: Instance,
  workflowId: string,
  dir: string,
  options: { force?: boolean } = {},
): Promise<PullResult> {
  if (!options.force) {
    const changes = await workflowDirChanges(dir).catch(() => null)
    if (changes && anyChange(changes)) return { kind: 'local-changes', changes }
  }
  const pulled = await instance.pull(workflowId)
  if (!pulled.ir || !pulled.graphHash) return { kind: 'empty' }
  await writeWorkflowDir(dir, toLocalFiles(pulled.ir), { workflowId, graphHash: pulled.graphHash })
  return { kind: 'pulled', graphHash: pulled.graphHash }
}

export type PushResult =
  | { kind: 'pushed'; graphHash: string }
  | { kind: 'nothing-to-push' }
  /** The files don't make a document: nothing was sent. */
  | { kind: 'invalid-files'; details: PushDetail[] }
  /** Someone saved on the instance since the pull: nothing was written there. */
  | { kind: 'moved-on'; message: string }
  | { kind: 'refused'; message: string; details: PushDetail[] }

export async function pushWorkflow(instance: Instance, dir: string): Promise<PushResult> {
  if (!anyChange(await workflowDirChanges(dir))) return { kind: 'nothing-to-push' }
  const { files, base } = await readWorkflowDir(dir)
  const built = fromLocalFiles(files)
  if (!built.ok) {
    return {
      kind: 'invalid-files',
      details: built.errors.map(({ file, nodeId, message }) => ({
        path: file,
        ...(nodeId !== undefined && { nodeId }),
        message,
      })),
    }
  }
  const outcome = await instance.push(base.workflowId, built.value, base.graphHash)
  if (outcome.kind === 'moved-on') return { kind: 'moved-on', message: outcome.message }
  if (outcome.kind === 'refused') {
    return { kind: 'refused', message: outcome.message, details: outcome.details }
  }
  // The folder now is what the instance holds: its files become the new base.
  await writeWorkflowDir(dir, files, { workflowId: base.workflowId, graphHash: outcome.graphHash })
  return { kind: 'pushed', graphHash: outcome.graphHash }
}

/** Whether the instance has moved on from what the folder was pulled at. Writes nothing. */
export async function fetchWorkflow(
  instance: Instance,
  dir: string,
): Promise<{ behind: boolean; local: boolean }> {
  const { base } = await readWorkflowDir(dir)
  const pulled = await instance.pull(base.workflowId)
  return {
    behind: pulled.graphHash !== base.graphHash,
    local: anyChange(await workflowDirChanges(dir)),
  }
}
