import { endSideOf, usedSides } from './node-sides'

export type CompactLabelSpot = 'right' | 'below' | 'left' | 'above-line'

type Edges = Parameters<typeof usedSides>[1]

// Asked on every frame of a pan, for every step drawn: worked out once per list of lines.
const spotsByEdges = new WeakMap<Edges, Map<string, CompactLabelSpot>>()

/**
 * Where a compact step's name goes: beside its icon, or on the first side no
 * line uses. With lines on all four it sits just above the one to the right.
 */
export function compactLabelSpot(nodeId: string, edges: Edges): CompactLabelSpot {
  let spots = spotsByEdges.get(edges)
  if (!spots) {
    spots = new Map()
    spotsByEdges.set(edges, spots)
  }
  const known = spots.get(nodeId)
  if (known) return known
  const spot = findSpot(nodeId, edges)
  spots.set(nodeId, spot)
  return spot
}

function findSpot(nodeId: string, edges: Edges): CompactLabelSpot {
  const used = usedSides(nodeId, edges)
  // The + at the end of a path takes its side as a line does.
  const end = endSideOf(nodeId, edges, used)
  if (end) used.add(end)
  if (!used.has('right')) return 'right'
  if (!used.has('bottom')) return 'below'
  if (!used.has('left')) return 'left'
  return 'above-line'
}
