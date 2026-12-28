import { useEffect, useRef } from 'react'
import { useNodesInitialized, useReactFlow } from '@xyflow/react'
import { FIT_VIEW_OPTIONS } from './canvas-viewport'

/** Keeps the whole graph in view while the Assistant builds it. */
export function FitWhileBuilding({
  building,
  nodeCount,
}: {
  building: boolean
  nodeCount: number
}) {
  const { fitView } = useReactFlow()
  const measured = useNodesInitialized()
  const seen = useRef(nodeCount)
  const due = useRef(false)
  useEffect(() => {
    if (building && nodeCount !== seen.current) due.current = true
    seen.current = nodeCount
    // The last nodes are measured only after the answer has ended.
    if (!measured || !due.current) return
    due.current = false
    void fitView({ ...FIT_VIEW_OPTIONS, duration: 300 })
  }, [building, measured, nodeCount, fitView])
  return null
}
