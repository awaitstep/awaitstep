import type { NodeBox, NodeSide } from './node-sides'

/** The canvas's dots, and the step a + rounds its gap up to. */
export const CANVAS_GRID = 40

/** Where nodes land, dragged or new: each dot and halfway to the next. */
export const SNAP_STEP = CANVAS_GRID / 2

/** The nearest spot nodes land on, so one put down by the pointer lines up with the rest. */
export function snapped({ x, y }: { x: number; y: number }): { x: number; y: number } {
  const nearest = (v: number) => Math.round(v / SNAP_STEP) * SNAP_STEP + 0
  return { x: nearest(x), y: nearest(y) }
}

/** Space between a node and one added beside it: whole grid steps. */
export const PLACE_GAP_X = 80
export const PLACE_GAP_Y = 80

const ceilGrid = (v: number) => Math.ceil(v / CANVAS_GRID) * CANVAS_GRID + 0
const floorGrid = (v: number) => Math.floor(v / CANVAS_GRID) * CANVAS_GRID + 0

function overlaps(a: NodeBox, b: NodeBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * Where a node added from `anchor`'s `side` lands: one step out on that side,
 * the gap rounded up to the canvas grid, moved across until it covers no other node.
 */
export function placeBeside(
  anchor: NodeBox,
  side: NodeSide,
  size: { width: number; height: number },
  others: readonly NodeBox[],
): { x: number; y: number } {
  // The near edge goes on the first grid line at least a gap away, so the gap
  // never shrinks below its size — even from an anchor off the grid. The other
  // axis is the anchor's own, so the line between them is straight.
  const first: { x: number; y: number } = {
    right: { x: ceilGrid(anchor.x + anchor.width + PLACE_GAP_X), y: anchor.y },
    left: { x: floorGrid(anchor.x - PLACE_GAP_X - size.width), y: anchor.y },
    bottom: { x: anchor.x, y: ceilGrid(anchor.y + anchor.height + PLACE_GAP_Y) },
    top: { x: anchor.x, y: floorGrid(anchor.y - PLACE_GAP_Y - size.height) },
  }[side]
  // A taken spot fans out across the direction of travel, as siblings do:
  // below → further right, beside → further down.
  const across =
    side === 'left' || side === 'right'
      ? { dx: 0, dy: ceilGrid(size.height + PLACE_GAP_Y) }
      : { dx: ceilGrid(size.width + PLACE_GAP_X), dy: 0 }

  return firstFree({ ...first, ...size }, across, others)
}

/** `wanted` moved down until it covers no other node. */
export function freeSpot(wanted: NodeBox, others: readonly NodeBox[]): { x: number; y: number } {
  return firstFree(wanted, { dx: 0, dy: ceilGrid(wanted.height + PLACE_GAP_Y) }, others)
}

function firstFree(
  wanted: NodeBox,
  step: { dx: number; dy: number },
  others: readonly NodeBox[],
): { x: number; y: number } {
  let box = wanted
  // Bounded: a canvas has far fewer nodes than this, so a free spot is always found.
  for (let i = 0; i < 200 && others.some((o) => overlaps(box, o)); i++) {
    box = { ...box, x: box.x + step.dx, y: box.y + step.dy }
  }
  return { x: box.x, y: box.y }
}
