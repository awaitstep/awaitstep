import type { FlowNode } from '../../stores/workflow-store'

// One map per node list, however many lines ask: a list is replaced, never changed in place.
const namesByList = new WeakMap<readonly FlowNode[], Map<string, string>>()

/** A node's name, without searching the list again for every line drawn on each drag. */
export function nodeNameIn(nodes: readonly FlowNode[], nodeId: string): string | undefined {
  let names = namesByList.get(nodes)
  if (!names) {
    names = new Map(nodes.map((n) => [n.id, n.data.irNode.name]))
    namesByList.set(nodes, names)
  }
  return names.get(nodeId)
}
