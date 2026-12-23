import { useCallback } from 'react'
import { useStoreApi } from '@xyflow/react'
import type { NodeType } from '@awaitstep/ir'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { nodeBox, NODE_HEIGHT, NODE_WIDTH } from '../../lib/canvas/node-sides'
import { freeSpot, snapped } from '../../lib/canvas/place-beside'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../stores/workflow-store'

/**
 * Adds a step picked from the list where it can be seen: where the canvas was
 * right-clicked, or in the middle of what is on screen, clear of other steps.
 */
export function useAddStep(): (type: NodeType) => void {
  const flow = useStoreApi()
  const { registry } = useNodeRegistry()

  return useCallback(
    (type) => {
      const { width, height, transform } = flow.getState()
      const [panX, panY, zoom] = transform
      const centre = useCanvasLayoutStore.getState().addStepAt ?? {
        x: (width / 2 - panX) / zoom,
        y: (height / 2 - panY) / zoom,
      }
      const { nodes, addNode } = useWorkflowStore.getState()
      const wanted = snapped({ x: centre.x - NODE_WIDTH / 2, y: centre.y - NODE_HEIGHT / 2 })
      const size = { width: NODE_WIDTH, height: NODE_HEIGHT }
      addNode(type, freeSpot({ ...wanted, ...size }, nodes.map(nodeBox)), registry)
    },
    [flow, registry],
  )
}
