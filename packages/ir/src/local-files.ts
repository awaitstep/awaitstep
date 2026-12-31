import { stepSourcePath } from './node-source.js'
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
 * A document as files someone keeps beside their own code: the graph in one
 * small file, each step's code and each project file as a file of its own,
 * and what only a canvas cares about (where the nodes sit) apart, so moving a
 * node never shows up in a review of the graph. `toLocalFiles` and
 * `fromLocalFiles` are each other's inverse and touch no disk.
 */

/** The graph: what the workflow does. */
export const LOCAL_GRAPH_FILE = 'workflow.json'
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
}

export type LocalState = Omit<WorkflowMetadata, 'name' | 'description'>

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

/** Splits a document into its local files. */
export function toLocalFiles(ir: ArtifactIR): LocalFiles {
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
    stepSources.push([path, code])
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
        message: `${LOCAL_GRAPH_FILE} names ${path}, which is missing`,
      })
    }
    return text ?? ''
  }

  const { name, description, entry, nodes, edges, runtime, ...top } = graph
  const { name: _name, description: _description, ...counters } = state as WorkflowMetadata

  const irNodes = nodes.map((node): WorkflowNode => {
    const { code, inputs, ...rest } = node
    const placed = own(layout.nodes, node.id)
    return {
      ...rest,
      ...(placed && { position: { x: placed.x, y: placed.y } }),
      data: { ...inputs, ...(code !== undefined && { code: read(code, node.id) }) },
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
