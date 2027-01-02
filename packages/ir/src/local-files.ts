import { isUnreadInlineFile, unwrapInlineCode, wrapInlineCode } from './local-inline.js'
import { stepSourcePath } from './node-source.js'
import { STEP_SOURCE_DIR } from './project-files.js'
import type {
  ArtifactIR,
  Edge,
  EdgeEntrySide,
  EdgeExitSide,
  Position,
  ProjectFile,
  Result,
  WorkflowMetadata,
  WorkflowNode,
  WorkflowRuntime,
} from './types.js'

/**
 * A document as files someone keeps beside their own code: the graph (its
 * settings, nodes and connections, which the CLI writes as one `workflow.ts`),
 * each step's code and each project file as a file of its own,
 * and what only a canvas cares about (where the nodes sit) apart, so moving a
 * node never shows up in a review of the graph. `toLocalFiles` and
 * `fromLocalFiles` are each other's inverse and touch no disk.
 */

/** Where its nodes sit and which sides its edges use. */
export const LOCAL_LAYOUT_FILE = 'layout.json'
/** What the place it was read from keeps count of: version number and dates. */
export const LOCAL_STATE_FILE = 'state.json'

/** A node in the graph file: `data` is its `inputs`, and a step's code is a path. */
export interface LocalNode extends Omit<WorkflowNode, 'position' | 'data'> {
  /** The file holding a step's code, in place of `data.code`. */
  code?: string
  inputs?: Record<string, unknown>
}

/** An edge in the graph file, without the sides a canvas drew it by. */
export interface LocalEdge extends Omit<Edge, 'source' | 'target' | 'sourceSide' | 'targetSide'> {
  from: string
  to: string
}

/**
 * A runtime whose project files are named, their text being files of their
 * own. One whose path is also a step's (an old stored version can hold such a
 * file) keeps its text here: the path on disk is the step's.
 */
export interface LocalRuntime extends Omit<WorkflowRuntime, 'files'> {
  files?: (string | ProjectFile)[]
}

export type LocalGraph = Omit<
  ArtifactIR,
  'metadata' | 'nodes' | 'edges' | 'entryNodeId' | 'runtime'
> &
  Pick<WorkflowMetadata, 'name' | 'description'> & {
    entry: string
    runtime?: LocalRuntime
    nodes: LocalNode[]
    edges: LocalEdge[]
  }

export interface LocalEdgeSides {
  sourceSide?: EdgeExitSide
  targetSide?: EdgeEntrySide
}

export interface LocalLayout {
  nodes: Record<string, Position>
  edges: Record<string, LocalEdgeSides>
  /**
   * The id of each connection, for a graph file that holds none (a list of
   * nodes in the order they run names no connection): by the nodes it joins.
   */
  edgeIds?: Record<string, string>
  /**
   * The node ids in the order the document lists them, for a graph file that
   * lists its nodes in the order they run. Generated code tells two nodes of
   * one name apart by which is listed first.
   */
  order?: string[]
}

export type LocalState = Omit<WorkflowMetadata, 'name' | 'description'>

/** A file stem made from a node's id, safe on any disk: what a node with no usable name goes by. */
const idStem = (nodeId: string) =>
  stepSourcePath(nodeId).slice(STEP_SOURCE_DIR.length + 1, -'.ts'.length)

const MAX_NAME_STEM = 48
/** Names a Windows disk keeps for itself, whatever follows the dot. */
const DEVICE_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/

/**
 * A file stem made from a node's name, for a person to read: "Fetch order"
 * is `fetch-order`. Lowercase, so two names a case-insensitive disk would
 * confuse never make two stems. Null when the name leaves nothing to go by.
 */
export function localNameStem(name: unknown): string | null {
  if (typeof name !== 'string') return null
  const stem = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_NAME_STEM)
    .replace(/^-+|-+$/g, '')
  return stem === '' || DEVICE_NAMES.test(stem) ? null : stem
}

/**
 * The paths already given out, compared the way a disk that ignores case
 * compares them: `nodes/FOO.json` and `nodes/foo.json` are one file there.
 */
class TakenPaths {
  private readonly paths = new Set<string>()
  constructor(paths: Iterable<string> = []) {
    for (const path of paths) this.add(path)
  }
  has(path: string): boolean {
    return this.paths.has(path.toLowerCase())
  }
  add(path: string): void {
    this.paths.add(path.toLowerCase())
  }
}

/** The first of `stem`, `stem-2`, `stem-3`… whose path nothing has yet; the path is then taken. */
function freePath(taken: TakenPaths, path: (stem: string) => string, stem: string): string {
  for (let count = 1; ; count++) {
    const candidate = path(count === 1 ? stem : `${stem}-${count}`)
    if (!taken.has(candidate)) {
      taken.add(candidate)
      return candidate
    }
  }
}

const STEP_FILE = new RegExp(`^${STEP_SOURCE_DIR}/[A-Za-z0-9_][A-Za-z0-9_-]*\\.ts$`)

/** Whether `text` imports the module a step's code is by its id: `./<id>.js`, where that code runs. */
function importsStep(text: string, stem: string): boolean {
  const name = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`['"\`](?:[^'"\`\\n]*/)?${name}(?:\\.[cm]?[jt]s)?['"\`]`).test(text)
}

/**
 * Names each step's code file after its node: `steps/fetch-order.ts`. The
 * path is the folder's own matter (a document holds a step's code, never
 * where it was kept), so a step keeps the file it already has (`kept`, by
 * node id) and a name another file has is left to that file.
 *
 * A step another file imports keeps the name its id gives it: where the code
 * runs its file goes by the id, so that is the name an import has to use.
 */
export function nameStepFiles(
  files: LocalFiles,
  kept: Readonly<Record<string, string>> = {},
): LocalFiles {
  const stepPaths = new Set(files.graph.nodes.flatMap((node) => node.code ?? []))
  // What a step may not take: every other file in the folder.
  const taken = new TakenPaths(Object.keys(files.sources).filter((path) => !stepPaths.has(path)))
  for (const file of files.graph.runtime?.files ?? []) {
    taken.add(typeof file === 'string' ? file : file.path)
  }
  const texts = Object.entries(files.sources)
  const imported = (node: LocalNode) =>
    texts.some(([path, text]) => path !== node.code && importsStep(text, idStem(node.id)))
  const settled = new Map<string, string>()
  for (const node of files.graph.nodes) {
    if (node.code === undefined) continue
    const byId = stepSourcePath(node.id)
    const path = imported(node) ? byId : Object.hasOwn(kept, node.id) ? kept[node.id]! : ''
    if (!STEP_FILE.test(path) || taken.has(path)) continue
    taken.add(path)
    settled.set(node.id, path)
  }
  const sources = new Map(Object.entries(files.sources))
  const moved: [string, string][] = []
  const nodes = files.graph.nodes.map((node) => {
    if (node.code === undefined || !sources.has(node.code)) return node
    const path =
      settled.get(node.id) ??
      freePath(
        taken,
        (one) => `${STEP_SOURCE_DIR}/${one}.ts`,
        localNameStem(node.name) ?? idStem(node.id),
      )
    moved.push([path, sources.get(node.code)!])
    return path === node.code ? node : { ...node, code: path }
  })
  for (const path of stepPaths) sources.delete(path)
  return {
    ...files,
    graph: { ...files.graph, nodes },
    sources: Object.fromEntries([...sources, ...moved]),
  }
}

export interface LocalFiles {
  graph: LocalGraph
  layout: LocalLayout
  state: LocalState
  /** Step code and project files by path, as they are written to disk. */
  sources: Record<string, string>
}

/** Why a set of local files is no document: the file, and the node when it is about one. */
export interface LocalFileError {
  file: string
  nodeId?: string
  message: string
}

/** What `toLocalFiles` needs to know of where the files go. */
export interface LocalFilesOptions {
  /**
   * The module an inline step's file imports `inline` from. With it, an inline
   * step's code is written inside a function (see `wrapInlineCode`); without,
   * as the lines it is.
   */
  inlineHelpers?: string
}

/** Splits a document into its local files. */
export function toLocalFiles(ir: ArtifactIR, options: LocalFilesOptions = {}): LocalFiles {
  // Entries, not assignments: an id or a path may be `__proto__`, which an
  // assignment would take for the object's prototype.
  const stepSources: [string, string][] = []
  const projectSources: [string, string][] = []
  const positions: [string, Position][] = []
  const sides: [string, LocalEdgeSides][] = []

  const nodes = ir.nodes.map((node): LocalNode => {
    const { position, data, ...rest } = node
    if (position) positions.push([node.id, position])
    if (node.type !== 'step' || typeof data.code !== 'string') return { ...rest, inputs: data }
    const { code, ...inputs } = data
    const path = stepSourcePath(node.id)
    const wrapped = inputs.inline === true && options.inlineHelpers !== undefined
    stepSources.push([path, wrapped ? wrapInlineCode(code, options.inlineHelpers!) : code])
    return { ...rest, code: path, inputs }
  })

  const edges = ir.edges.map((edge): LocalEdge => {
    const { source, target, sourceSide, targetSide, ...rest } = edge
    if (sourceSide || targetSide) {
      sides.push([
        edge.id,
        { ...(sourceSide && { sourceSide }), ...(targetSide && { targetSide }) },
      ])
    }
    return { ...rest, from: source, to: target }
  })

  const { metadata, nodes: _nodes, edges: _edges, entryNodeId, runtime, ...top } = ir
  const { name, description, ...state } = metadata
  const stepPaths = new Set(stepSources.map(([path]) => path))
  return {
    graph: {
      name,
      ...(description !== undefined && { description }),
      ...top,
      ...(runtime && { runtime: localRuntime(runtime, stepPaths, projectSources) }),
      entry: entryNodeId,
      nodes,
      edges,
    },
    layout: { nodes: Object.fromEntries(positions), edges: Object.fromEntries(sides) },
    state,
    sources: Object.fromEntries([...projectSources, ...stepSources]),
  }
}

function localRuntime(
  runtime: WorkflowRuntime,
  stepPaths: ReadonlySet<string>,
  sources: [string, string][],
): LocalRuntime {
  const { files, ...rest } = runtime
  if (!files) return rest
  const taken = new Set(stepPaths)
  return {
    ...rest,
    files: files.map((file) => {
      // A second file at a path, a step's or another project file's, has no
      // place on disk: it stays whole in the graph file.
      if (taken.has(file.path)) return file
      taken.add(file.path)
      sources.push([file.path, file.source])
      return file.path
    }),
  }
}

const own = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined

/**
 * Builds the document a set of local files stands for, or says which file
 * stops it: a step or project file the graph names and `sources` lacks.
 * Whether the document is a valid one is `validateArtifact`'s to say.
 *
 * The graph file alone decides what the workflow does: the layout file gives
 * positions and edge sides and nothing else, the state file the counters, so
 * neither can change a name, an input or where an edge goes.
 */
export function fromLocalFiles(files: LocalFiles): Result<ArtifactIR, LocalFileError[]> {
  const { graph, layout, state, sources } = files
  const errors: LocalFileError[] = []
  const read = (path: string, nodeId?: string): string => {
    const text = own(sources, path)
    if (text === undefined) {
      errors.push({
        file: path,
        ...(nodeId !== undefined && { nodeId }),
        message: `The workflow uses ${path}, but the file is missing`,
      })
    }
    return text ?? ''
  }

  // An inline step's file may hold its code inside a function: the step is the code in it.
  const inlineCode = (path: string, nodeId: string): string => {
    const text = read(path, nodeId)
    if (isUnreadInlineFile(text)) {
      errors.push({
        file: path,
        nodeId,
        message: `The CLI can’t read the code in ${path}. Write only imports and comments, then “export default inline(async () => {” on a line of its own, the code, and “})” on the last line`,
      })
    }
    return unwrapInlineCode(text)
  }

  const { name, description, entry, nodes, edges, runtime, ...top } = graph
  const { name: _name, description: _description, ...counters } = state as WorkflowMetadata

  const irNodes = nodes.map((node): WorkflowNode => {
    const { code, inputs, ...rest } = node
    const placed = own(layout.nodes, node.id)
    return {
      ...rest,
      ...(placed && { position: { x: placed.x, y: placed.y } }),
      data: {
        ...inputs,
        ...(code !== undefined && {
          code:
            node.type === 'step' && inputs?.inline === true
              ? inlineCode(code, node.id)
              : read(code, node.id),
        }),
      },
    }
  })

  const irEdges = edges.map((edge): Edge => {
    const { from, to, ...rest } = edge
    const { sourceSide, targetSide } = own(layout.edges, edge.id) ?? {}
    return {
      ...rest,
      source: from,
      target: to,
      ...(sourceSide && { sourceSide }),
      ...(targetSide && { targetSide }),
    }
  })

  const irRuntime = runtime && remoteRuntime(runtime, read)
  if (errors.length > 0) return { ok: false, errors }

  return {
    ok: true,
    value: {
      ...top,
      metadata: { ...counters, name, ...(description !== undefined && { description }) },
      nodes: irNodes,
      edges: irEdges,
      entryNodeId: entry,
      ...(irRuntime && { runtime: irRuntime }),
    } as ArtifactIR,
  }
}

function remoteRuntime(runtime: LocalRuntime, read: (path: string) => string): WorkflowRuntime {
  const { files, ...rest } = runtime
  if (!files) return rest
  return {
    ...rest,
    files: files.map((file): ProjectFile =>
      typeof file === 'string' ? { path: file, source: read(file) } : file,
    ),
  }
}
