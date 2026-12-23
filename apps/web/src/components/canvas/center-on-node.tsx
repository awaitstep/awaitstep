import { useEffect, useRef } from 'react'
import { useNodesInitialized, useReactFlow } from '@xyflow/react'

/** Centres the view on one node once, as soon as the graph has been measured. */
export function CenterOnNode({ nodeId }: { nodeId: string }) {
  const initialized = useNodesInitialized()
  const { fitView } = useReactFlow()
  const centred = useRef<string | null>(null)

  useEffect(() => {
    if (!initialized || centred.current === nodeId) return
    centred.current = nodeId
    void fitView({ nodes: [{ id: nodeId }], maxZoom: 1, padding: 0.6, duration: 0 })
  }, [initialized, nodeId, fitView])

  return null
}
