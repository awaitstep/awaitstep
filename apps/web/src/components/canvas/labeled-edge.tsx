import { memo } from 'react'
import { pointOnBezier } from '../../lib/canvas/edge-point'
import { EDGE_HIGHLIGHT_COLOR, EDGE_HIGHLIGHT_WIDTH, EDGE_WIDTH } from '../../lib/canvas/edge-flow'
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react'
import { EdgeInsert, useEdgeInsertable } from './edge-insert'

export const LabeledEdge = memo(function LabeledEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  data,
  style,
  markerEnd,
}: EdgeProps) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  })

  // Clear of the label, which sits halfway.
  const insertAt = pointOnBezier(edgePath, label ? 0.82 : 0.5)
  const insertable = useEdgeInsertable()

  const hovered = data?.hovered === true
  const highlighted = data?.selected === true || hovered
  const containerColor = typeof data?.containerColor === 'string' ? data.containerColor : undefined

  const edgeStyle = highlighted
    ? { ...style, stroke: EDGE_HIGHLIGHT_COLOR, strokeWidth: EDGE_HIGHLIGHT_WIDTH }
    : containerColor
      ? { ...style, stroke: containerColor, strokeWidth: EDGE_WIDTH }
      : style

  const labelColor = highlighted ? EDGE_HIGHLIGHT_COLOR : (containerColor ?? undefined)

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={edgeStyle} markerEnd={markerEnd} />
      {insertable && insertAt && (
        <EdgeLabelRenderer>
          <EdgeInsert edgeId={id} source={source} target={target} x={insertAt.x} y={insertAt.y} />
        </EdgeLabelRenderer>
      )}
      {label && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto absolute rounded bg-card px-1 py-0.5 font-mono text-2xs leading-none text-muted-foreground border border-border"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              ...(labelColor
                ? {
                    color: labelColor,
                    borderColor: `color-mix(in oklch, ${labelColor} 40%, transparent)`,
                  }
                : {}),
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
})
