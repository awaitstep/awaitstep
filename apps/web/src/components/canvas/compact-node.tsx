import { useCallback, useEffect, type ReactNode } from 'react'
import { useStore, useUpdateNodeInternals } from '@xyflow/react'
import { compactLabelSpot, type CompactLabelSpot } from '../../lib/canvas/compact-label'
import { NODE_PART_ATTRIBUTE } from '../../lib/canvas/node-settings-anchor'
import { cn } from '../../lib/utils'

const LABEL_AT: Record<CompactLabelSpot, string> = {
  right: 'left-full top-1/2 ml-3 -translate-y-1/2',
  below: 'left-1/2 top-full mt-3 -translate-x-1/2 items-center text-center',
  left: 'right-full top-1/2 mr-3 -translate-y-1/2 items-end text-right',
  'above-line': 'bottom-1/2 left-full mb-1.5 ml-3',
}

/** The detailed card's own height, with its config line and without (`node-base.tsx`). */
const CARD_HEIGHT = { withDetail: 82, plain: 53 }

interface CompactNodeProps {
  nodeId: string
  label: string
  detail?: ReactNode
  icon: ReactNode
  /** The kind's colours, for the icon square. */
  accent: string
  /** The square's border and ring: selected, running, in error. */
  frame?: string
  /** A run's result or a problem mark, on the square's corner. */
  badge?: ReactNode
  /** Handles and the step's own buttons, placed against the square. */
  children?: ReactNode
}

/**
 * A step as its icon with its name beside it. The box stays the size of the
 * detailed card, with the square at its centre: a step sits on the same line
 * in both views, and its lines join the same sides, which the box decides.
 */
export function CompactNode({
  nodeId,
  label,
  detail,
  icon,
  accent,
  frame,
  badge,
  children,
}: CompactNodeProps) {
  const labelSpot = useStore(useCallback((s) => compactLabelSpot(nodeId, s.edges), [nodeId]))
  const updateNodeInternals = useUpdateNodeInternals()
  // The handles moved with the box: React Flow measures them again, going in and coming back.
  useEffect(() => {
    updateNodeInternals(nodeId)
    return () => {
      requestAnimationFrame(() => updateNodeInternals(nodeId))
    }
  }, [nodeId, updateNodeInternals])

  return (
    <div
      className="pointer-events-none flex w-[220px] items-center justify-center"
      style={{ height: detail ? CARD_HEIGHT.withDetail : CARD_HEIGHT.plain }}
    >
      <div
        {...{ [NODE_PART_ATTRIBUTE]: 'body' }}
        className="group pointer-events-auto relative size-14 shrink-0"
      >
        <div
          className={cn(
            'flex size-14 items-center justify-center rounded-[14px] border border-current/40 bg-card transition-[border-color,box-shadow,opacity] duration-150 [&_img]:size-6 [&_svg]:size-6',
            accent,
            frame,
          )}
        >
          {icon}
        </div>
        {badge}
        <div
          {...{ [NODE_PART_ATTRIBUTE]: 'name' }}
          className={cn('absolute flex w-max max-w-44 flex-col gap-0.5', LABEL_AT[labelSpot])}
        >
          <span className="max-w-full truncate text-sm font-semibold leading-tight text-foreground">
            {label}
          </span>
          {detail && (
            <span className="max-w-full truncate text-2xs leading-tight text-muted-foreground">
              {detail}
            </span>
          )}
        </div>
        {children}
      </div>
    </div>
  )
}
