import { runNamesOf, typedDollarNotice, type ArtifactIR } from '@awaitstep/ir'

/** What a save says of a node: the version is stored all the same. */
export interface SaveWarning {
  nodeId: string
  nodeName: string
  message: string
}

/** At most this many nodes are named. */
const MAX_WARNINGS = 50

/**
 * Each node with a `${…}` typed in a text field, which is sent as text and may be meant as an
 * expression. One warning a node: its id has no length limit, and is said once.
 */
export function typedDollarWarnings(
  ir: Pick<ArtifactIR, 'nodes' | 'edges' | 'nameStyle'>,
): SaveWarning[] {
  // A version stored long ago is reverted to as it is, whatever it holds.
  if (!Array.isArray(ir.nodes)) return []
  const namesAt = runNamesOf(ir.nodes, ir.edges, ir.nameStyle)
  const warnings: SaveWarning[] = []
  for (const node of ir.nodes) {
    if (warnings.length >= MAX_WARNINGS) break
    if (typeof node?.type !== 'string' || !node.data || typeof node.data !== 'object') continue
    const message = typedDollarNotice(node.type, node.data, (code) =>
      namesAt(node.id, node.type === 'http_request').expressionFor(code),
    )
    if (message) warnings.push({ nodeId: node.id, nodeName: node.name, message })
  }
  return warnings
}
