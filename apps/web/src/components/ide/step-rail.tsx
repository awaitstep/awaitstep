import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import type { RailRow } from '../../lib/ide/step-rail-layout'

/** Lines the steps' icons and names up with the Trigger row's, above the list. */
const LEFT = 16
const ICON = 20
const INDENT = 22
/** The row pads 6px, then the 16px name: the icon sits on the name's line. */
const NAME_CENTER = 14
/** The line over the name of an arm's first step, which says which arm it is. */
const ARM_LINE = 14
/** The rail is structural, not a divider: `border` (8% white) disappears on the card. */
const LINE = 'bg-muted-foreground/35'

/** The center of the rail line at a depth, inside the row's left gutter. */
function railX(depth: number): number {
  return LEFT + ICON / 2 + depth * INDENT
}

interface StepRailProps {
  layout: RailRow
  icon: ReactNode
  /** The kind's colours, for the icon square. */
  accent: string
  /** The graph's entry: its icon is outlined. */
  entry: boolean
  /** The row names its arm over the step's name, so everything sits a line lower. */
  armLine: boolean
}

/**
 * The list's left rail: one vertical line per active level, the step's icon on
 * it, and a tick where an arm leaves its container. It is CSS, not a canvas —
 * the side bar stays narrow and every row keeps its row height.
 */
export function StepRail({ layout, icon, accent, entry, armLine }: StepRailProps) {
  const { depth, lanes, below, connector } = layout
  const center = NAME_CENTER + (armLine ? ARM_LINE : 0)
  return (
    <span
      className="relative shrink-0 self-stretch"
      style={{ width: railX(depth) + ICON / 2 }}
      aria-hidden
    >
      {lanes.map((lane) => (
        <span
          key={`${lane.level}:${lane.to}`}
          className={cn('absolute w-px', LINE)}
          style={{
            left: railX(lane.level),
            top: 0,
            ...(lane.to === 'dot' ? { height: center } : { bottom: 0 }),
          }}
        />
      ))}
      {below && (
        <span
          className={cn('absolute w-px', LINE)}
          style={{ left: railX(depth), top: center, bottom: 0 }}
        />
      )}
      {connector && (
        <span
          className={cn('absolute h-px', LINE)}
          style={{ left: railX(depth - 1), top: center, width: INDENT }}
        />
      )}
      {/* The card behind the tint, so the line does not show through it. */}
      <span
        className={cn(
          'absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card',
          entry && 'ring-1 ring-primary-ink',
        )}
        style={{ left: railX(depth), top: center }}
      >
        <span className={cn('flex h-5 w-5 items-center justify-center rounded', accent)}>
          {icon}
        </span>
      </span>
    </span>
  )
}
