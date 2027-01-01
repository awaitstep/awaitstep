import {
  checkSavedCode,
  checkSavedDocument,
  durationProblems,
  requiredFieldProblems,
} from '@awaitstep/codegen'
import {
  CUSTOM_NODE_TYPE_PREFIX,
  LOCAL_GRAPH_FILE,
  isLocalNodePath,
  MAX_PROJECT_FILE_BYTES,
  PACKAGE_MANIFEST_PATH,
  projectFileBytes,
  validatePackageManifest,
  isBuiltinNodeType,
  type ArtifactIR,
  type LocalFiles,
  type LocalFinding,
  type NodeDefinition,
} from '@awaitstep/ir'
import { documentOf } from './sync.js'

/**
 * Checks a workflow folder without the instance: the files are built into the
 * workflow document and judged by the code a save and a check run there, so
 * what is refused here is refused there, in the same words. What only the
 * instance knows stays its to say: which nodes are installed there, what the
 * Library holds, what the sign-in may do.
 */

/** What a check found; the same shape the local canvas shows. */
export type CheckFinding = LocalFinding

/** Node types no registry holds: checked on the instance, or built into the generator. */
const notARegistryNode = (type: string) =>
  isBuiltinNodeType(type) || type === 'race' || type.startsWith(CUSTOM_NODE_TYPE_PREFIX)

/**
 * Turns what a save says about the document into a finding about the files:
 * a step's code is in its own file, and everything else is in the graph file.
 * The node is always named; a message that opens with "<name>: " loses that opening, so the
 * name is said once.
 */
/** The file a node is kept in: its own, where it has one. */
const fileOf = (files: LocalFiles, nodeId: string): string =>
  (files.nodePaths && Object.hasOwn(files.nodePaths, nodeId) && files.nodePaths[nodeId]) ||
  LOCAL_GRAPH_FILE

/** A save's path into the document (`nodes.2.data.url`), as the node's own file names it (`inputs.url`). */
const inNodeFile = (path: string): string =>
  path.replace(/^nodes\.[^.]+\.data(\.|$)/, 'inputs$1').replace(/^nodes\.[^.]+\.?/, '')

function at(files: LocalFiles) {
  const nodes = new Map(files.graph.nodes.map((node) => [node.id, node]))
  return (error: { path: string; message: string; nodeId?: string }): CheckFinding => {
    const node = error.nodeId === undefined ? undefined : nodes.get(error.nodeId)
    const code = node && error.path.endsWith('.data.code') ? node.code : undefined
    const own = node !== undefined && fileOf(files, node.id) !== LOCAL_GRAPH_FILE
    const opening = node ? `${node.name}: ` : ''
    const message =
      opening && error.message.startsWith(opening)
        ? error.message.slice(opening.length)
        : error.message
    return {
      file:
        typeof code === 'string' ? code : ((node && fileOf(files, node.id)) ?? LOCAL_GRAPH_FILE),
      ...(node && { node: node.name, nodeId: node.id }),
      ...(typeof code !== 'string' &&
        error.path &&
        error.path !== 'nodes' && { path: own ? inNodeFile(error.path) : error.path }),
      message,
    }
  }
}

/**
 * A graph file that is JSON but not a graph: said here, in words, before
 * anything reads into it.
 */
function shapeProblem(graph: unknown): string | null {
  const { nodes, edges } = graph as { nodes?: unknown; edges?: unknown }
  const isObject = (value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  if (!Array.isArray(nodes) || !nodes.every(isObject)) return '“nodes” must be a list of nodes'
  if (!Array.isArray(edges) || !edges.every(isObject)) {
    return '“edges” must be a list of connections'
  }
  return null
}

/**
 * What a push would be refused for in the folder's other files, by the rules
 * the instance judges a file write with: a file too large to keep, and a
 * `package.json` it can't take. A step's code is part of the graph and is
 * judged with it.
 */
function projectFileFindings(files: LocalFiles, texts: Record<string, string>): CheckFinding[] {
  const stepCode = new Set(files.graph.nodes.flatMap((node) => node.code ?? []))
  const findings: CheckFinding[] = []
  for (const [path, text] of Object.entries(files.sources)) {
    if (stepCode.has(path) || !Object.hasOwn(texts, path)) continue
    if (projectFileBytes(text) > MAX_PROJECT_FILE_BYTES) {
      findings.push({ file: path, message: `File exceeds ${MAX_PROJECT_FILE_BYTES} bytes` })
      continue
    }
    if (path !== PACKAGE_MANIFEST_PATH) continue
    for (const { message } of validatePackageManifest(text)) findings.push({ file: path, message })
  }
  return findings
}

/** A file in the nodes folder that the graph file doesn't list: it is no part of the workflow. */
function unlistedNodeFiles(files: LocalFiles, texts: Record<string, string>): CheckFinding[] {
  const listed = new Set(Object.values(files.nodePaths ?? {}))
  if (listed.size === 0) return []
  return Object.keys(texts)
    .filter((path) => isLocalNodePath(path) && !listed.has(path))
    .map((path) => ({
      file: path,
      message: `${LOCAL_GRAPH_FILE} doesn’t list this file, so it isn’t part of the workflow. To use it, add its path to “nodes” there. Otherwise, delete it`,
      warning: true,
    }))
}

export function checkWorkflowFiles(
  files: LocalFiles,
  texts: Record<string, string>,
  definitions: ReadonlyMap<string, NodeDefinition>,
): CheckFinding[] {
  const shape = shapeProblem(files.graph)
  if (shape) return [{ file: LOCAL_GRAPH_FILE, message: shape }]
  const project = [...projectFileFindings(files, texts), ...unlistedNodeFiles(files, texts)]
  const built = documentOf(files, texts)
  if (!built.ok) {
    const names = new Map(files.graph.nodes.map((node) => [node.id, node.name]))
    return [
      ...built.errors.map(({ file, nodeId, message }) => ({
        file,
        ...(nodeId !== undefined && { node: names.get(nodeId) ?? nodeId, nodeId }),
        message,
      })),
      ...project,
    ]
  }
  const finding = at(files)

  const document = checkSavedDocument(built.value)
  if (!document.ok) return [...document.errors.map(finding), ...project]
  // The folder holds one document and no version before it: its code writes names as it says.
  const saved = checkSavedCode(document.value, document.value)
  if (!saved.ok) return [...saved.errors.map(finding), ...project]

  const ir = saved.value
  const definitionOf = (type: string) => definitions.get(type)
  const findings: CheckFinding[] = [...project]
  const missing = new Set<string>()
  for (const node of ir.nodes) {
    if (notARegistryNode(node.type) || definitions.has(node.type) || missing.has(node.type))
      continue
    missing.add(node.type)
    findings.push({
      file: fileOf(files, node.id),
      node: node.name,
      nodeId: node.id,
      message: `“${node.type}” isn’t installed in this repository, so its inputs weren’t checked. If it’s in the registry, run \`awaitstep node add ${node.type}\``,
      warning: true,
    })
  }
  const known: ArtifactIR = { ...ir, nodes: ir.nodes.filter((node) => !missing.has(node.type)) }
  // Both are a deploy's to refuse: a save takes a node half filled in, or with a duration it
  // can't read yet.
  for (const found of [
    ...requiredFieldProblems(known, definitionOf),
    ...durationProblems(known, definitionOf),
  ]) {
    findings.push({
      ...finding({ path: '', message: found.message, nodeId: found.nodeId }),
      warning: true,
    })
  }
  return findings
}
