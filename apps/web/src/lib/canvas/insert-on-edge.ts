import { CANVAS_GRID, PLACE_GAP_X, PLACE_GAP_Y } from './place-beside'
import { edgeSides, exitSideOf, nodeBox, NODE_HEIGHT, NODE_WIDTH } from './node-sides'

interface PositionedNode {
  id: string
  position: { x: number; y: number }
  measured?: { width?: number; height?: number }
}

interface GraphEdge {
  source: string
  target: string
  sourceHandle?: string | null
}

const ceilGrid = (v: number) => Math.ceil(v / CANVAS_GRID) * CANVAS_GRID + 0

/** `from` and every node the graph leads to from it, never going back through `stop`. */
function downstream(from: string, stop: string, edges: readonly GraphEdge[]): Set<string> {
  const found = new Set([from])
  const queue = [from]
  while (queue.length > 0) {
    const id = queue.pop()!
    for (const edge of edges) {
      if (edge.source !== id || edge.target === stop || found.has(edge.target)) continue
      found.add(edge.target)
      queue.push(edge.target)
    }
  }
  return found
}

/**
 * Where a node put on `edge` goes, and how far the nodes after it move to make
 * room: a gap past the edge's source, in the target's column (or row, for an
 * edge running across). Nothing moves when the edge is already long enough.
 */
export function roomOnEdge(
  nodes: readonly PositionedNode[],
  edges: readonly GraphEdge[],
  edge: GraphEdge,
): {
  position: { x: number; y: number }
  shift: { ids: Set<string>; dx: number; dy: number }
} | null {
  const sourceNode = nodes.find((n) => n.id === edge.source)
  const targetNode = nodes.find((n) => n.id === edge.target)
  if (!sourceNode || !targetNode) return null
  const source = nodeBox(sourceNode)
  const target = nodeBox(targetNode)
  const across = (exitSideOf(edge.sourceHandle) ?? edgeSides(source, target).exit) === 'right'
  const still = { ids: new Set<string>(), dx: 0, dy: 0 }

  // An edge that runs back up (or left) has no "after" to move: it goes halfway.
  const backwards = across
    ? target.x < source.x + source.width
    : target.y < source.y + source.height
  if (backwards) {
    const middle = (a: number, b: number) => Math.round((a + b) / 2 / CANVAS_GRID) * CANVAS_GRID + 0
    return {
      position: { x: middle(source.x, target.x), y: middle(source.y, target.y) },
      shift: still,
    }
  }

  const ids = downstream(edge.target, edge.source, edges)
  if (across) {
    const x = ceilGrid(source.x + source.width + PLACE_GAP_X)
    const dx = Math.max(0, ceilGrid(x + NODE_WIDTH + PLACE_GAP_X - target.x))
    return { position: { x, y: target.y }, shift: dx > 0 ? { ids, dx, dy: 0 } : still }
  }
  const y = ceilGrid(source.y + source.height + PLACE_GAP_Y)
  const dy = Math.max(0, ceilGrid(y + NODE_HEIGHT + PLACE_GAP_Y - target.y))
  return { position: { x: target.x, y }, shift: dy > 0 ? { ids, dx: 0, dy } : still }
}
