import type { WorkflowNode } from '@awaitstep/ir'
import { fallbackPosition } from '../hydrate-workflow'
import { NODE_WIDTH } from '../canvas/node-sides'

export interface Place {
  x: number
  y: number
}

const GAP = 80
const ROW = 160

export type Places = Record<string, Place>

/**
 * Where every node is drawn, and the places given to nodes the layout file doesn't place: a row
 * under the placed ones, a gap apart, so none lands on or against a node that has a place.
 * A place given before (`kept`) stays, so moving one node never shifts the others.
 */
export function nodePlaces(
  nodes: readonly WorkflowNode[],
  kept: Places = {},
): { places: Places; given: Places } {
  const placed = nodes.flatMap((node) => (node.position ? [node.position] : []))
  const left = Math.min(...placed.map((place) => place.x))
  const under = Math.max(...placed.map((place) => place.y)) + ROW
  const places: Places = {}
  const given: Places = {}
  let unplaced = 0
  nodes.forEach((node, index) => {
    let place = node.position
    if (!place) {
      const slot = unplaced++
      place = Object.hasOwn(kept, node.id)
        ? kept[node.id]!
        : placed.length === 0
          ? fallbackPosition(index)
          : { x: left + slot * (NODE_WIDTH + GAP), y: under }
      Object.defineProperty(given, node.id, { value: place, enumerable: true })
    }
    Object.defineProperty(places, node.id, { value: place, enumerable: true })
  })
  return { places, given }
}
