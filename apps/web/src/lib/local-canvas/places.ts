import type { WorkflowNode } from '@awaitstep/ir'
import { fallbackPosition } from '../hydrate-workflow'
import { NODE_WIDTH } from '../canvas/node-sides'

export interface Place {
  x: number
  y: number
}

const GAP = 80
const ROW = 160

/**
 * Where every node is drawn. A node the layout file doesn't place goes in a row under the placed
 * ones, a gap apart, so it never lands on or against a node that has a place.
 */
export function nodePlaces(nodes: readonly WorkflowNode[]): Record<string, Place> {
  const placed = nodes.flatMap((node) => (node.position ? [node.position] : []))
  const left = Math.min(...placed.map((place) => place.x))
  const under = Math.max(...placed.map((place) => place.y)) + ROW
  const places: Record<string, Place> = {}
  let unplaced = 0
  nodes.forEach((node, index) => {
    const place =
      node.position ??
      (placed.length === 0
        ? fallbackPosition(index)
        : { x: left + unplaced++ * (NODE_WIDTH + GAP), y: under })
    Object.defineProperty(places, node.id, { value: place, enumerable: true })
  })
  return places
}
