import { contentHash, fromLocalFiles, toLocalFiles, type LocalFiles } from '@awaitstep/ir'
import type { Instance, PushDetail } from './instance.js'
import {
  OWN_FILES,
  anyChange,
  hashesOf,
  readState,
  readWorkflowDir,
  stateProblem,
  workflowDirChanges,
  writeState,
  writeWorkflowDir,
  type WorkflowDirChanges,
} from './workflow-dir.js'

/** Pulling and pushing one workflow folder. The only code here that contacts the instance. */

export type PullResult =
  | { kind: 'pulled'; graphHash: string }
  | { kind: 'empty' }
  /** The folder has edits a pull would overwrite; `force` pulls anyway. */
  | { kind: 'local-changes'; changes: WorkflowDirChanges }
  /** The folder holds files but no usable `state.json`: its edits can't be told, so it is kept. */
  | { kind: 'no-state' }
  /** A project file has the name of one of the folder's own files. */
  | { kind: 'name-taken'; path: string }

export async function pullWorkflow(
  instance: Instance,
  workflowId: string,
  dir: string,
  options: { force?: boolean } = {},
): Promise<PullResult> {
  if (!options.force) {
    const state = await readState(dir)
    if (state.kind === 'unreadable' || (state.kind === 'missing' && state.hasFiles)) {
      return { kind: 'no-state' }
    }
    if (state.kind === 'ok') {
      const changes = await workflowDirChanges(dir)
      if (anyChange(changes)) return { kind: 'local-changes', changes }
    }
  }
  const [pulled, project] = await Promise.all([
    instance.pull(workflowId),
    instance.project(workflowId),
  ])
  if (!pulled.ir || !pulled.graphHash) return { kind: 'empty' }
  if (project.graphHash !== pulled.graphHash) {
    throw new Error('The workflow was saved on the instance while it was being pulled. Pull again.')
  }
  const files = toLocalFiles(pulled.ir)
  const taken = Object.keys(project.files).find((path) => OWN_FILES.includes(path))
  if (taken) return { kind: 'name-taken', path: taken }
  // The version holds the project files as its last save found them; the
  // instance's own files are the truth, so any that differ are read from there.
  const named = new Set(
    (files.graph.runtime?.files ?? []).filter((file) => typeof file === 'string'),
  )
  for (const path of named) {
    if (!Object.hasOwn(project.files, path)) delete files.sources[path]
  }
  for (const [path, hash] of Object.entries(project.files)) {
    const have = Object.hasOwn(files.sources, path) ? files.sources[path] : undefined
    // One kept whole in the graph file (its path is a step's) stays there.
    if (have === undefined && !named.has(path) && inGraphFile(files, path)) continue
    if (have === undefined || contentHash(have) !== hash) {
      files.sources[path] = await instance.file(workflowId, path)
    }
  }
  await writeWorkflowDir(dir, files, {
    workflowId,
    graphHash: pulled.graphHash,
    project: project.files,
  })
  return { kind: 'pulled', graphHash: pulled.graphHash }
}

const inGraphFile = (files: LocalFiles, path: string) =>
  (files.graph.runtime?.files ?? []).some((file) => typeof file !== 'string' && file.path === path)

export type PushResult =
  | { kind: 'pushed'; graphHash: string }
  | { kind: 'nothing-to-push' }
  /** The files don't make a document: nothing was sent. */
  | { kind: 'invalid-files'; details: PushDetail[] }
  /** Someone saved on the instance since the pull: nothing was written there. */
  | { kind: 'moved-on'; message: string }
  | { kind: 'refused'; message: string; details: PushDetail[] }
  /** Part of the push landed before the instance refused a file; `landed` says what. */
  | { kind: 'partly'; message: string; details: PushDetail[]; landed: string[] }

const MOVED_ON = 'It was saved on the instance since your pull'

/** The files a Trigger node's save rewrites on the instance itself, so their hash moves with the graph. */
const ENTRY_FILES: readonly string[] = ['handlers/fetch.ts', 'handlers/scheduled.ts']

/**
 * Sends what changed: the graph (with each step's code) as one guarded save,
 * then each changed project file with the hash the pull saw, then one commit
 * of those files into the version. Nothing is sent when the instance has
 * moved on from what was pulled. Only `state.json` is written here, once for
 * each part that lands, so a push cut off halfway knows what it already did.
 */
export async function pushWorkflow(instance: Instance, dir: string): Promise<PushResult> {
  const changes = await workflowDirChanges(dir)
  const { files, base, texts } = await readWorkflowDir(dir)
  if (!anyChange(changes) && !base.uncommitted) return { kind: 'nothing-to-push' }

  const stepCode = new Set(files.graph.nodes.flatMap((node) => node.code ?? []))
  const isProjectFile = (path: string) =>
    !OWN_FILES.includes(path) &&
    (Object.hasOwn(base.project, path) || (!stepCode.has(path) && !Object.hasOwn(base.files, path)))
  const written = [...changes.changed, ...changes.added].filter(isProjectFile)
  const deleted = changes.removed.filter(isProjectFile)
  const graphChanged =
    changes.changed.length + changes.added.length + changes.removed.length >
    written.length + deleted.length

  const theirs = await instance.project(base.workflowId)
  if (theirs.graphHash !== base.graphHash) return { kind: 'moved-on', message: MOVED_ON }
  const hashOf = (hashes: Record<string, string>, path: string) =>
    Object.hasOwn(hashes, path) ? hashes[path]! : null
  for (const path of [...written, ...deleted]) {
    if (hashOf(base.project, path) !== hashOf(theirs.files, path)) {
      return { kind: 'moved-on', message: `${path} changed on the instance` }
    }
  }

  // What the instance now holds of this folder, recorded as each part lands.
  const now = {
    graphHash: base.graphHash,
    files: { ...base.files },
    project: { ...base.project },
    uncommitted: base.uncommitted ?? false,
  }
  const landed: string[] = []
  const record = () =>
    writeState(dir, {
      ...files.state,
      workflowId: base.workflowId,
      graphHash: now.graphHash,
      files: now.files,
      project: now.project,
      ...(now.uncommitted && { uncommitted: true }),
    })
  const stopped = (message: string, details: PushDetail[] = []): PushResult =>
    landed.length === 0
      ? { kind: 'refused', message, details }
      : { kind: 'partly', message, details, landed }

  // The hash each file write hands back: what the pull saw, unless the graph save below moved it.
  const seen = { ...base.project }
  if (graphChanged) {
    // A project file removed here is no longer the graph's to name.
    const runtime = files.graph.runtime
    const graph = runtime?.files
      ? {
          ...files.graph,
          runtime: {
            ...runtime,
            files: runtime.files.filter(
              (file) => typeof file !== 'string' || Object.hasOwn(texts, file),
            ),
          },
        }
      : files.graph
    const built = fromLocalFiles({ ...files, graph })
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
    if (outcome.kind === 'moved-on') return { kind: 'moved-on', message: MOVED_ON }
    if (outcome.kind === 'refused') {
      return { kind: 'refused', message: outcome.message, details: outcome.details }
    }
    now.graphHash = outcome.graphHash
    const sent = hashesOf(texts)
    for (const path of Object.keys(now.files)) {
      if (!isProjectFile(path) && !Object.hasOwn(sent, path)) delete now.files[path]
    }
    for (const [path, hash] of Object.entries(sent)) {
      if (!isProjectFile(path)) now.files[path] = hash
    }
    landed.push('the graph')
    await record()
    // A save that adds or drops a Trigger rewrites its entry files on the
    // instance. One of those being pushed too goes over what that save left,
    // not over what the pull saw; any other file that moved is someone else's.
    if ([...written, ...deleted].some((path) => ENTRY_FILES.includes(path))) {
      const after = await instance.project(base.workflowId)
      if (after.graphHash !== now.graphHash) return stopped(MOVED_ON)
      for (const path of ENTRY_FILES) {
        const hash = hashOf(after.files, path)
        if (hash === null) delete seen[path]
        else seen[path] = hash
      }
    }
  }

  for (const path of [...written, ...deleted]) {
    const text = Object.hasOwn(texts, path) ? texts[path] : undefined
    const held = hashOf(seen, path)
    let hash: string | null = null
    // Removed here and already gone there needs no request.
    if (text !== undefined || held !== null) {
      const outcome =
        text === undefined
          ? await instance.deleteFile(base.workflowId, path, held!)
          : await instance.writeFile(base.workflowId, path, text, held)
      if (outcome.kind === 'moved-on') {
        const message = `${path} changed on the instance`
        return landed.length === 0 ? { kind: 'moved-on', message } : stopped(message)
      }
      if (outcome.kind === 'refused') return stopped(`${path}: ${outcome.message}`, outcome.details)
      hash = outcome.hash
      now.uncommitted = true
    }
    if (text === undefined) {
      delete now.files[path]
      delete now.project[path]
    } else {
      now.files[path] = contentHash(text)
      now.project[path] = hash ?? contentHash(text)
    }
    landed.push(path)
    await record()
  }

  if (now.uncommitted) {
    const outcome = await instance.commit(base.workflowId)
    if (outcome.kind !== 'saved') {
      return stopped(
        `The files are saved, but not in a version yet. Push again. Reason: ${outcome.message}`,
      )
    }
    // The commit answers with the graph the instance holds. Another one means
    // someone saved between the check above and here: their hash is not kept
    // as ours, so the next fetch and push see that the instance moved on.
    now.uncommitted = false
    await record()
    if (outcome.graphHash !== now.graphHash) return stopped(MOVED_ON)
  }
  return { kind: 'pushed', graphHash: now.graphHash }
}

/** Whether the instance has moved on from what the folder was pulled at. Writes nothing. */
export async function fetchWorkflow(
  instance: Instance,
  dir: string,
): Promise<{ behind: boolean; local: boolean }> {
  const state = await readState(dir)
  if (state.kind !== 'ok') throw new Error(stateProblem(dir))
  const base = state.state
  const theirs = await instance.project(base.workflowId)
  const paths = new Set([...Object.keys(base.project), ...Object.keys(theirs.files)])
  const filesMoved = [...paths].some((path) => base.project[path] !== theirs.files[path])
  return {
    behind: theirs.graphHash !== base.graphHash || filesMoved,
    local: anyChange(await workflowDirChanges(dir)),
  }
}
