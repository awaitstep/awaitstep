import { Position, type Node, type NodeHandle } from '@xyflow/react'
import { HANDLE_ID, NODE_HEIGHT, NODE_WIDTH } from './node-sides'

export interface NodeSize {
  width: number
  height: number
}

/** A side handle's box (`node-handles.tsx`): 10px, centred on the side. */
const HANDLE_SIZE = 10
const HALF = HANDLE_SIZE / 2

/**
 * Half a pixel off: the browser measures whole pixels, so a drawn node never
 * matches this size and React Flow always replaces it, and its handles, with
 * what it measured.
 */
const ASSUMED_SIZE: NodeSize = { width: NODE_WIDTH, height: NODE_HEIGHT + 0.5 }

function handle(
  side: keyof typeof HANDLE_ID,
  type: NodeHandle['type'],
  position: Position,
  centre: { x: number; y: number },
): NodeHandle {
  return {
    id: HANDLE_ID[side],
    type,
    position,
    x: centre.x - HALF,
    y: centre.y - HALF,
    width: HANDLE_SIZE,
    height: HANDLE_SIZE,
  }
}

const BOTTOM = handle('bottom', 'source', Position.Bottom, { x: NODE_WIDTH / 2, y: NODE_HEIGHT })

/** Where a step's four side handles sit on a box of the assumed size. */
const STEP_HANDLES: NodeHandle[] = [
  handle('top', 'target', Position.Top, { x: NODE_WIDTH / 2, y: 0 }),
  handle('left', 'target', Position.Left, { x: 0, y: NODE_HEIGHT / 2 }),
  BOTTOM,
  handle('right', 'source', Position.Right, { x: NODE_WIDTH, y: NODE_HEIGHT / 2 }),
]
/** The Trigger node has one handle, its exit (`trigger-node.tsx`). */
const TRIGGER_HANDLES: NodeHandle[] = [BOTTOM]

const cache = new WeakMap<object, { known: NodeSize | undefined; node: object }>()

/**
 * The node as React Flow should take it when only the nodes in view are
 * drawn. A node carrying the size React Flow measured (`known`, or its own
 * `measured` when nothing is known) is passed through with no `handles`, so
 * the measured handles stand. One whose size the app dropped or never stored
 * (undo, a reload, a preview) gets the measured size back. One it has
 * never drawn gets an assumed size and handles, so it still counts as ready,
 * its edges can be drawn and the view can fit to it. Cached per node object,
 * so an unchanged node keeps its identity and React Flow does not take it in
 * again.
 */
export function withAssumedSize<N extends Node>(node: N, known?: NodeSize): N {
  if (known) {
    if (node.measured?.width === known.width && node.measured.height === known.height) return node
  } else if (node.measured?.width && node.measured.height) {
    return node
  }
  const cached = cache.get(node)
  if (cached && cached.known === known) return cached.node as N
  const next: N = known
    ? { ...node, measured: known }
    : {
        ...node,
        measured: ASSUMED_SIZE,
        handles: node.handles ?? (node.type === 'trigger' ? TRIGGER_HANDLES : STEP_HANDLES),
      }
  cache.set(node, { known, node: next })
  return next
}
