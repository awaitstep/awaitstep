import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import type { StepPlacement } from '@awaitstep/codegen'
import type { StepRow } from '../../lib/ide/step-order'
import type { RailRow } from '../../lib/ide/step-rail-layout'
import { cn } from '../../lib/utils'
import { AssistantMarkChip, type AssistantMark } from '../canvas/assistant-marks'
import { StepRail } from './step-rail'
import { StepRowMenu, type StepOpenArm, type StepOutgoingEdge } from './step-row-menu'

interface StepRowItemProps {
  row: StepRow
  name: string
  icon: ReactNode
  /** The kind's colours, for the icon square. */
  accent: string
  meta: string | null
  /** What this arm's path runs next (where a branch's or wait's arms meet on), by name. */
  thenRuns?: string | null
  folded: boolean
  /** The graph's entry node gets the entry marker. */
  entry: boolean
  /** The walk never reaches this node from the entry. */
  unreachable: boolean
  /** The vertical lines this row draws. */
  rail: RailRow
  tabbable: boolean
  active: boolean
  selected: boolean
  /** A pending graph edit adds or changes this node: it shows the unsaved dot. */
  unsaved?: boolean
  /** What Steppy would do to it. */
  mark?: AssistantMark
  /** The connections out of this node; the menu offers one entry per connection. */
  outgoing: readonly StepOutgoingEdge[]
  /** A branching node: its slots are named, so it never takes a plain "after". */
  branching?: boolean
  /** The node's slots with nothing in them (an empty arm, after the block). */
  openArms?: readonly StepOpenArm[]
  /** False when the workspace cannot edit: the menu stays, disabled. */
  canCreate: boolean
  /** Why it is disabled, worded for the person. */
  readOnlyMessage: string | null
  onPick: (nodeId: string) => void
  onFold: (nodeId: string) => void
  onFocusRow: (nodeId: string) => void
  onCreate: (placement: StepPlacement) => void
  onRemove: (nodeId: string) => void
}

/** One row of the Steps list, with its fold control and its actions menu. */
export function StepRowItem({
  row,
  name,
  icon,
  accent,
  meta,
  thenRuns = null,
  folded,
  entry,
  unreachable,
  rail,
  tabbable,
  active,
  selected,
  unsaved = false,
  mark,
  outgoing,
  branching = false,
  openArms = [],
  canCreate,
  readOnlyMessage,
  onPick,
  onFold,
  onFocusRow,
  onCreate,
  onRemove,
}: StepRowItemProps) {
  const Chevron = folded ? ChevronRight : ChevronDown

  function handleClick() {
    onPick(row.nodeId)
  }

  function handleFocus(event: React.FocusEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) onFocusRow(row.nodeId)
  }

  function handleChevronClick(event: React.MouseEvent) {
    event.stopPropagation()
    onFold(row.nodeId)
  }

  return (
    <div
      role="treeitem"
      tabIndex={tabbable ? 0 : -1}
      data-step-id={row.nodeId}
      aria-level={row.depth + 1}
      aria-expanded={row.container ? !folded : undefined}
      aria-selected={selected}
      aria-current={active ? 'true' : undefined}
      onClick={handleClick}
      onFocus={handleFocus}
      className={cn(
        'group flex min-h-8 w-full cursor-pointer items-start gap-2 pr-2 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
        selected
          ? 'bg-primary-ink/10 text-foreground shadow-[inset_2px_0_0_var(--color-primary)]'
          : active
            ? 'bg-muted/70 text-foreground'
            : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground',
      )}
    >
      <StepRail
        layout={rail}
        icon={icon}
        accent={accent}
        entry={entry}
        armLine={row.arm !== null}
      />
      <span className="min-w-0 flex-1 py-1.5">
        {row.arm !== null && (
          <span className="block h-3.5 truncate font-mono text-2xs leading-3.5 text-primary-ink">
            {row.arm}
          </span>
        )}
        <span className="block truncate text-xs text-foreground">
          {name}
          {entry && (
            <span className="ml-1.5 rounded bg-primary-ink/10 px-1 py-px text-2xs text-primary-ink">
              Entry
            </span>
          )}
          {unreachable && (
            <span className="ml-1.5 rounded bg-muted px-1 py-px text-2xs text-muted-foreground">
              Not connected
            </span>
          )}
        </span>
        {meta && <span className="block truncate text-2xs text-muted-foreground">{meta}</span>}
        {thenRuns && (
          <span className="block truncate text-2xs text-muted-foreground/80">then {thenRuns}</span>
        )}
      </span>
      <span
        className={cn(
          'flex h-5 shrink-0 items-center gap-1',
          row.arm !== null ? 'mt-[18px]' : 'mt-1',
        )}
      >
        {mark && <AssistantMarkChip mark={mark} />}
        {unsaved && (
          <span
            aria-label="Unsaved changes"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-warning"
          />
        )}
        <StepRowMenu
          nodeId={row.nodeId}
          name={name}
          outgoing={outgoing}
          branching={branching}
          openArms={openArms}
          onChoose={onCreate}
          onRemove={onRemove}
          disabled={!canCreate}
          disabledReason={readOnlyMessage}
        />
        {row.container && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={folded ? `Expand ${name}` : `Collapse ${name}`}
            onClick={handleChevronClick}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Chevron className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
    </div>
  )
}
