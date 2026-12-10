import { useCallback, useMemo, useState } from 'react'
import type { Node, NodeChange } from '@xyflow/react'
import { withAssumedSize, type NodeSize } from '../lib/canvas/assumed-size'

type Sizes = Readonly<Record<string, NodeSize>>

/**
 * The nodes to hand a React Flow that draws only what is in view.
 *
 * React Flow measures a node when it draws it, but forgets the size whenever
 * the node object it was given changes and arrives without one (a rebuilt
 * preview, an undo, a reload), and it does not measure a node it has already
 * drawn again. So every size it reports is kept here by node id and given
 * back; a node it has never drawn gets an assumed size (`withAssumedSize`).
 *
 * Pass every node change to `recordSizes` (alongside the flow's own handler,
 * if it has one) and render the returned nodes.
 */
export function useDrawableNodes<T extends Node>(nodes: readonly T[]) {
  const [sizes, setSizes] = useState<Sizes>({})

  const recordSizes = useCallback((changes: readonly NodeChange[]) => {
    setSizes((prev) => {
      let next: Record<string, NodeSize> | null = null
      for (const change of changes) {
        if (change.type !== 'dimensions' || !change.dimensions) continue
        const { width, height } = change.dimensions
        const known = (next ?? prev)[change.id]
        if (known && known.width === width && known.height === height) continue
        next ??= { ...prev }
        next[change.id] = { width, height }
      }
      return next ?? prev
    })
  }, [])

  const drawable = useMemo(
    () => nodes.map((node) => withAssumedSize(node, sizes[node.id])),
    [nodes, sizes],
  )

  return { nodes: drawable, recordSizes }
}
