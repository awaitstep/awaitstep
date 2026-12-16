import type { WorkflowNode } from '@awaitstep/ir'
import { ApiError } from '../api-client'

/** A node the source could not be built for, as the graph names it. */
export interface MissingNode {
  nodeId: string
  name: string
  /** The API's reason: not installed, not reachable from this project, not published yet, or broken. */
  reason: string
  /**
   * `registry`: a marketplace node the organization hasn't installed, which
   * the marketplace can install. `library`: a custom node from the Library.
   */
  kind: 'registry' | 'library'
  /** How many nodes of this kind the API named, this one included. */
  count: number
}

/**
 * The node that kept the source from loading: the first finding the API sent
 * that names a node in the loaded graph — a marketplace node that isn't
 * installed (`node`), or a Library node (`custom:`) this project cannot
 * reach, with no published version, or whose package is broken (`library`).
 * Null for any other failure, which the workspace reports as it always has.
 */
export function missingNode(
  error: unknown,
  nodes: readonly Pick<WorkflowNode, 'id' | 'type' | 'name'>[] | undefined,
): MissingNode | null {
  if (!(error instanceof ApiError) || !nodes) return null
  const found: {
    node: Pick<WorkflowNode, 'id' | 'name'>
    reason: string
    kind: MissingNode['kind']
  }[] = []
  for (const diagnostic of error.diagnostics) {
    if (diagnostic.nodeId === undefined) continue
    const node = nodes.find((candidate) => candidate.id === diagnostic.nodeId)
    if (!node) continue
    if (diagnostic.source === 'node') {
      found.push({ node, reason: diagnostic.message, kind: 'registry' })
    } else if (diagnostic.source === 'library' && node.type.startsWith('custom:')) {
      found.push({ node, reason: diagnostic.message, kind: 'library' })
    }
  }
  const first = found[0]
  if (!first) return null
  return {
    nodeId: first.node.id,
    name: first.node.name,
    reason: first.reason,
    kind: first.kind,
    count: found.filter((entry) => entry.kind === first.kind).length,
  }
}

/** What the toast says when Code switches to the canvas for such a node: the API's own reason. */
export function missingNodeMessage(node: MissingNode): string {
  if (node.kind === 'registry') {
    // The API's reason names the node already.
    return node.count > 1
      ? `Code can’t open: ${node.count} nodes aren’t installed in this organization.`
      : `Code can’t open: ${node.reason}`
  }
  return `Code can’t open because of “${node.name}”: ${node.reason}`
}
