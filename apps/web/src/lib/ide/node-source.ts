import type { ArtifactIR, WorkflowNode } from '@awaitstep/ir'
import { STEP_SOURCE_DIR, contentHash, loadArtifact, stepSourcePath } from '@awaitstep/ir'
import { normalizeStepModules } from '@awaitstep/codegen'
import type { SourceFile, WorkflowFull } from '../api-client'
import { dirname, basename } from './file-tree'
import type { Problem } from './problems'
import { fileLabels, stepFileLabels, type FileLabels, type StepFileNames } from './step-labels'

/**
 * The nodes whose body Code shows as a file of its own: builtin steps,
 * wherever they sit — top level, inside a container, in a function. Other
 * builtins have settings, not code; custom nodes keep their read-only module.
 */
export function isStepNode(node: Pick<WorkflowNode, 'type'>): boolean {
  return node.type === 'step'
}

/**
 * The step file names of a graph's nodes, where there is no workspace to ask
 * (the canvas): the same rule as `stepSources`, without the stored files.
 */
export function graphStepLabels(nodes: readonly WorkflowNode[]): FileLabels {
  const steps = nodes
    .filter(isStepNode)
    .map((node) => ({ path: stepSourcePath(node.id), name: node.name }))
  return fileLabels(stepFileLabels(steps))
}

/** The body a step source shows: exactly `data.code`, an empty file while the node has none. */
export function stepCode(node: Pick<WorkflowNode, 'data'>): string {
  const code = node.data.code
  return typeof code === 'string' ? code : ''
}

export interface StepSourceCollision {
  path: string
  /** The step nodes that map to the path, in document order. */
  nodeIds: string[]
  /** A project file is stored at the path (from before the folder was reserved); it keeps it. */
  stored: boolean
}

export interface StepSources {
  /** One file per step node, in the document's node order; a node in `collisions` has none. */
  files: SourceFile[]
  byNode: ReadonlyMap<string, SourceFile>
  /** Path → node id. */
  byPath: ReadonlyMap<string, string>
  /**
   * Paths that cannot be one step's file: two nodes map to them, or a
   * project file is stored there. Only an imported document can produce
   * either (an id spelled exactly like another id's rewritten path; a
   * `steps/` file from before the folder was reserved). Nothing is projected
   * for such a path, so no edit can ever be routed to the wrong node or
   * shown under a file's name; the workspace reports them instead.
   */
  collisions: StepSourceCollision[]
  /** The file name shown for each step file, from the step's name (`stepFileLabels`). */
  names: StepFileNames
}

const NO_STORED: ReadonlySet<string> = new Set()

/**
 * The step sources of a version document: a view, never stored, whose text
 * is the node's code and whose hash is the precondition a step draft is
 * checked against before it is saved (the same hash the file ETags use).
 * `storedPaths` are the project files actually stored; one at a step's path
 * wins, and the step is reported rather than shadowed.
 */
export function stepSources(
  ir: ArtifactIR,
  storedPaths: ReadonlySet<string> = NO_STORED,
): StepSources {
  const claims = new Map<string, WorkflowNode[]>()
  for (const node of ir.nodes) {
    if (!isStepNode(node)) continue
    const path = stepSourcePath(node.id)
    const claimsForPath = claims.get(path)
    if (claimsForPath) claimsForPath.push(node)
    else claims.set(path, [node])
  }

  const files: SourceFile[] = []
  const byNode = new Map<string, SourceFile>()
  const byPath = new Map<string, string>()
  const collisions: StepSourceCollision[] = []
  const named: { path: string; name: string }[] = []
  for (const [path, nodes] of claims) {
    const stored = storedPaths.has(path)
    if (nodes.length > 1 || stored) {
      collisions.push({ path, nodeIds: nodes.map((n) => n.id), stored })
      continue
    }
    const node = nodes[0]!
    const source = stepCode(node)
    const file: SourceFile = { path, source, role: 'source', hash: contentHash(source) }
    files.push(file)
    byNode.set(node.id, file)
    byPath.set(path, node.id)
    named.push({ path, name: node.name })
  }
  // A file stored in the folder keeps its own name on screen, and a path two
  // steps claim is still named by generated code: no step shows under either.
  const reserved = [
    ...[...storedPaths].filter((path) => dirname(path).toLowerCase() === STEP_SOURCE_DIR),
    ...collisions.map((collision) => collision.path),
  ].map(basename)
  return { files, byNode, byPath, collisions, names: stepFileLabels(named, reserved) }
}

/**
 * The document with the edited bodies written back into their nodes and
 * nothing else touched: node order, settings, positions, edges, trigger,
 * metadata and runtime come through as they were. An edit for a node that
 * is not a step node, or that the document does not have, is ignored — the
 * saver refuses those before it gets here — and an edit equal to the
 * current body leaves the node as it is, so an unchanged file never moves
 * the graph.
 */
export function applyStepSources(ir: ArtifactIR, edits: ReadonlyMap<string, string>): ArtifactIR {
  if (edits.size === 0) return ir
  let changed = false
  const nodes = ir.nodes.map((node) => {
    const code = edits.get(node.id)
    if (code === undefined || !isStepNode(node) || code === stepCode(node)) return node
    changed = true
    return { ...node, data: { ...node.data, code } }
  })
  return changed ? { ...ir, nodes } : ir
}

/** The loaded version as a document Code can patch, with the base its save names. */
export interface LoadedVersion {
  /** The stored document, parsed and migrated — every byte the canvas saved. */
  doc: ArtifactIR
  /** `WorkflowFull.graphHash` for `doc`: the `baseGraphHash` a save built on it sends. */
  graphHash: string
}

/**
 * The version document behind a `/full` response, or null while there is no
 * version or the stored text cannot be read as one (a legacy or
 * schema-invalid row). Null means Code shows no step files and refuses to
 * save any: it would have nothing sound to patch.
 */
export function loadVersionDocument(
  full: Pick<WorkflowFull, 'version' | 'graphHash'> | undefined,
): LoadedVersion | null {
  if (!full?.version || full.graphHash === null || typeof full.version.ir !== 'string') return null
  const result = loadArtifact(full.version.ir)
  // A version saved before steps were modules opens as modules here as on
  // the canvas: the file shown, the draft's base hash and the document a save
  // patches all agree, and the next save stores the module form.
  return result.ok ? { doc: normalizeStepModules(result.value), graphHash: full.graphHash } : null
}

/**
 * A collision as a Problems entry, so the person learns why a step has no
 * file in Code. A stored file's entry navigates to that file (renaming it
 * frees the path); two steps sharing a path have no file to open, so the
 * entry names the path instead.
 */
export function stepCollisionProblems(collisions: readonly StepSourceCollision[]): Problem[] {
  return collisions.map(({ path, nodeIds, stored }) => ({
    file: stored ? path : '',
    line: 1,
    column: 1,
    endLine: 1,
    endColumn: 1,
    severity: 'warning',
    source: 'workflow',
    message: stored
      ? `A project file holds ${path}, so step ${nodeIds.join(', ')} has no file here. Rename the file to edit the step in Code.`
      : `Steps ${nodeIds.join(', ')} would all be ${path}; none of them is shown here. Edit them on the canvas.`,
  }))
}

/**
 * The document without `runtime.files`, the snapshot of the project files
 * the version was stored with. The file table is the truth and the save
 * folds it in again; sent back, the snapshot would re-seed a project whose
 * files were all deleted since, as if the document were an import. The
 * other runtime fields stay: their folding is the server's, which strips a
 * trigger-code or dependencies block once a file owns it and would lose
 * one that only this version still carries.
 */
export function withoutFileSnapshot(ir: ArtifactIR): ArtifactIR {
  if (ir.runtime?.files === undefined) return ir
  const { files: _files, ...runtime } = ir.runtime
  if (Object.keys(runtime).length > 0) return { ...ir, runtime }
  const { runtime: _runtime, ...rest } = ir
  // Dropping one optional key keeps the document the kind it was; TypeScript
  // widens a rest of a union to the keys the members share.
  return rest as ArtifactIR
}
