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

/**
 * Sends what changed: the graph (with each step's code) as one guarded save,
 * then each changed project file with the hash the pull saw, then one commit
 * of those files into the version. Nothing is sent when the instance has
 * moved on from what was pulled. Afterwards only `state.json` is written.
 */
export async function pushWorkflow(instance: Instance, dir: string): Promise<PushResult> {
  const changes = await workflowDirChanges(dir)
  if (!anyChange(changes)) return { kind: 'nothing-to-push' }
  const { files, base, texts } = await readWorkflowDir(dir)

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
  for (const path of [...written, ...deleted]) {
    const seen = Object.hasOwn(base.project, path) ? base.project[path] : undefined
    const now = Object.hasOwn(theirs.files, path) ? theirs.files[path] : undefined
    if (seen !== now) return { kind: 'moved-on', message: `${path} changed on the instance` }
  }

  let graphHash = base.graphHash
  const landed: string[] = []
  const state = () => ({
    ...files.state,
    workflowId: base.workflowId,
    graphHash,
    files: recorded,
    project,
  })
  // What the instance now holds of this folder, kept as each part lands.
  const recorded = { ...base.files }
  const project = { ...base.project }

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
    graphHash = outcome.graphHash
    const sent = hashesOf(texts)
    for (const path of Object.keys(recorded)) {
      if (!isProjectFile(path) && !Object.hasOwn(sent, path)) delete recorded[path]
    }
    for (const [path, hash] of Object.entries(sent)) {
      if (!isProjectFile(path)) recorded[path] = hash
    }
    landed.push('the graph')
  }

  for (const path of [...written, ...deleted]) {
    const seen = Object.hasOwn(base.project, path) ? base.project[path]! : null
    const text = Object.hasOwn(texts, path) ? texts[path] : undefined
    const outcome =
      text === undefined
        ? await instance.deleteFile(base.workflowId, path, seen!)
        : await instance.writeFile(base.workflowId, path, text, seen)
    if (outcome.kind !== 'done') {
      const message =
        outcome.kind === 'moved-on' ? `${path} changed on the instance` : outcome.message
      const details = outcome.kind === 'refused' ? outcome.details : []
      if (landed.length === 0) {
        return outcome.kind === 'moved-on'
          ? { kind: 'moved-on', message }
          : { kind: 'refused', message: `${path}: ${message}`, details }
      }
      await writeState(dir, state())
      return { kind: 'partly', message: `${path}: ${message}`, details, landed }
    }
    if (text === undefined) {
      delete recorded[path]
      delete project[path]
    } else {
      recorded[path] = contentHash(text)
      project[path] = outcome.hash ?? contentHash(text)
    }
    landed.push(path)
  }

  if (written.length + deleted.length > 0) {
    const outcome = await instance.commit(base.workflowId)
    if (outcome.kind === 'saved') graphHash = outcome.graphHash
    else {
      await writeState(dir, state())
      return { kind: 'partly', message: outcome.message, details: [], landed }
    }
  }
  await writeState(dir, state())
  return { kind: 'pushed', graphHash }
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
