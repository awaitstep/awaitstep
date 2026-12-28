import { saveWarningOf, useSaveWarningsStore } from '../../lib/save-warnings'
import { useNodeId, useStore } from '@xyflow/react'
import { useCallback, type ReactNode } from 'react'
import { Check, Clock, Loader2, Pause, X, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'
import { getNodeVisuals } from '../../lib/node-icon-map'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { useRunOverlayStore, type StepStatus } from '../../stores/run-overlay-store'
import { useShallow } from 'zustand/react/shallow'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useAssistantMark } from './assistant-marks'
import { NodeHandles } from './node-handles'
import { NodeSettingsButton } from './node-settings-button'
import { NodeToolbar } from './node-toolbar'
import { CompactNode } from './compact-node'
import { useCanvasDensity } from './canvas-density'

interface NodeBaseProps {
  label: string
  /** The IR node type: picks the icon, the kind colour and the kind line. */
  nodeType: string
  /** Replaces the kind line (a Library node reads "Custom node"). */
  kind?: string
  /** A short chip at the right, such as a Library node's version. */
  chip?: string
  selected?: boolean
  warning?: boolean
  /** One line of the node's config, under the header. */
  children?: ReactNode
}

/**
 * The worst validation issue reported for this node, with its message —
 * errors outrank warnings. Nodes show it as a badge so publish problems are
 * visible on the canvas, not only in the panel.
 */
function useNodeIssue(
  nodeId: string | null,
): { severity: 'error' | 'warning'; message: string } | null {
  // A new object each read: compared by value, or the store's snapshot never settles.
  return useWorkflowStore(
    useShallow(
      useCallback(
        (s) => {
          if (!nodeId || !s.validationResult) return null
          let warning: { severity: 'warning'; message: string } | null = null
          for (const issue of s.validationResult.issues) {
            if (issue.nodeId !== nodeId) continue
            if (issue.severity === 'error')
              return { severity: 'error' as const, message: issue.message }
            warning ??= { severity: 'warning' as const, message: issue.message }
          }
          return warning
        },
        [nodeId],
      ),
    ),
  )
}

const STATUS_BORDER: Record<StepStatus, string> = {
  complete: 'border-status-success/50',
  running: 'border-status-info/65 ring-[3px] ring-status-info/15',
  paused: 'border-status-warning/65 ring-[3px] ring-status-warning/12',
  errored: 'border-status-error/65 ring-[3px] ring-status-error/12',
  timed_out: 'border-status-warning/65 ring-[3px] ring-status-warning/12',
  pending: 'opacity-60',
  skipped: 'opacity-30',
}

/** The chip a run puts in the node's header (board 31a, "During a run"). */
const STATUS_CHIP: Partial<Record<StepStatus, { text: string; className: string }>> = {
  running: { text: 'Running', className: 'bg-status-info/15 text-status-info' },
  paused: { text: 'Paused', className: 'bg-status-warning/15 text-status-warning' },
  complete: { text: 'Done', className: 'bg-status-success/15 text-status-success' },
  errored: { text: 'Failed', className: 'bg-status-error/15 text-status-error' },
  timed_out: { text: 'Timed out', className: 'bg-status-warning/15 text-status-warning' },
}

/** New or Changed, by the Assistant's last message. */
const MARK_CLASS = 'bg-primary font-medium text-primary-foreground'

/** The same result in the compact view, which has room for a mark but not a word. */
const STATUS_MARK: Partial<Record<StepStatus, LucideIcon>> = {
  running: Loader2,
  paused: Pause,
  complete: Check,
  errored: X,
  timed_out: Clock,
}

/** A canvas node (board 31a): kind rail, icon tile, name over kind, one config line. */
export function NodeBase({
  label,
  nodeType,
  kind,
  chip,
  selected = false,
  warning,
  children,
}: NodeBaseProps) {
  const nodeId = useNodeId()
  const { registry } = useNodeRegistry()
  const definition = registry.get(nodeType)
  const visuals = getNodeVisuals(nodeType, definition?.icon)
  const kindLine = kind ?? definition?.name ?? nodeType
  const { active: overlayActive, nodeStatuses } = useRunOverlayStore()
  const stepStatus =
    nodeId && Object.hasOwn(nodeStatuses, nodeId) ? nodeStatuses[nodeId] : undefined
  const runStatus = overlayActive ? stepStatus : undefined
  const mark = useAssistantMark(nodeId)
  const statusChip = runStatus ? STATUS_CHIP[runStatus] : undefined
  const StatusMark = runStatus ? STATUS_MARK[runStatus] : undefined
  const validationIssue = useNodeIssue(nodeId)
  // What the last save warned of (a call it cannot reach): under the canvas's own check.
  const shown = useWorkflowStore(
    useShallow((s) => ({ workflowId: s.workflowId, graphHash: s.graphHash })),
  )
  const saveWarning = useSaveWarningsStore((s) => saveWarningOf(s, shown, nodeId))
  const issue =
    validationIssue ?? (saveWarning ? { severity: 'warning' as const, message: saveWarning } : null)
  const badge = overlayActive
    ? null
    : issue
      ? {
          className: issue.severity === 'error' ? 'bg-status-error' : 'bg-status-warning',
          title: issue.message,
        }
      : warning
        ? { className: 'bg-status-warning', title: 'Unknown node type' }
        : null

  const editable = useStore((s) => s.nodesConnectable)
  const density = useCanvasDensity()
  const toolbar = nodeId && editable && !overlayActive && (
    <NodeToolbar nodeId={nodeId} selected={selected} compact={density === 'compact'} />
  )

  if (density === 'compact' && nodeId) {
    return (
      <CompactNode
        nodeId={nodeId}
        label={label}
        detail={children}
        icon={visuals.paletteIcon}
        accent={visuals.accent}
        frame={cn(
          runStatus && !selected && STATUS_BORDER[runStatus],
          selected && 'border-primary-ink ring-[3px] ring-primary-ink/20',
          !overlayActive && issue?.severity === 'error' && 'border-status-error/70',
        )}
        badge={
          statusChip && StatusMark ? (
            <span
              role="img"
              aria-label={statusChip.text}
              title={statusChip.text}
              className="absolute -right-2 -top-2 rounded-full border-2 border-background bg-background"
            >
              <span
                className={cn(
                  'flex size-[18px] items-center justify-center rounded-full',
                  statusChip.className,
                )}
              >
                <StatusMark
                  aria-hidden
                  strokeWidth={3}
                  className={cn('size-2.5', runStatus === 'running' && 'animate-spin')}
                />
              </span>
            </span>
          ) : mark && !badge ? (
            <span
              className={cn(
                'absolute -right-3 -top-2 rounded-full px-1.5 py-px text-2xs',
                MARK_CLASS,
              )}
            >
              {mark}
            </span>
          ) : (
            badge && (
              <span
                className={cn(
                  'absolute -right-1 -top-1 size-2.5 rounded-full border border-card',
                  badge.className,
                )}
                title={badge.title}
              />
            )
          )
        }
      >
        {toolbar ||
          (selected && !overlayActive && (
            <span className="absolute bottom-full right-0 pb-1">
              <NodeSettingsButton />
            </span>
          ))}
        <NodeHandles nodeId={nodeId} nodeName={label} selected={selected} />
      </CompactNode>
    )
  }

  return (
    <div
      className={cn(
        'group relative w-[220px] rounded-[12px] border border-border bg-card transition-[border-color,box-shadow,opacity] duration-150 hover:shadow-[0_8px_24px_rgb(0_0_0/0.45)]',
        runStatus && !selected && STATUS_BORDER[runStatus],
        selected && 'border-primary-ink ring-[3px] ring-primary-ink/20',
        // A run overlay owns the border while it is active; outside a run,
        // validation errors take precedence over the selected border.
        !overlayActive && issue?.severity === 'error' && 'border-status-error/70',
      )}
    >
      <span
        aria-hidden
        className={cn('absolute bottom-[9px] left-0 top-[9px] w-[2px] rounded-full', visuals.rail)}
      />
      {badge && (
        <div
          className={cn(
            'absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-card',
            badge.className,
          )}
          title={badge.title}
        />
      )}

      <div className="flex items-center gap-2 py-[9px] pl-3 pr-2.5">
        <div
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] [&_img]:size-3.5 [&_svg]:size-3.5',
            visuals.accent,
          )}
        >
          {visuals.paletteIcon}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold leading-tight text-foreground">
            {label}
          </span>
          <span className="truncate text-2xs leading-tight text-muted-foreground">{kindLine}</span>
        </div>
        {selected && nodeId && !overlayActive && !editable && <NodeSettingsButton />}
        {statusChip ? (
          <span
            className={cn(
              'flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-2xs',
              statusChip.className,
            )}
          >
            {runStatus === 'running' && <Loader2 aria-hidden className="h-3 w-3 animate-spin" />}
            {statusChip.text}
          </span>
        ) : mark ? (
          <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-2xs', MARK_CLASS)}>
            {mark}
          </span>
        ) : (
          chip && (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-2xs text-muted-foreground">
              {chip}
            </span>
          )
        )}
      </div>

      {children && (
        <div className="truncate border-t border-border/60 py-1.5 pl-3 pr-2.5 font-mono text-2xs text-muted-foreground">
          {children}
        </div>
      )}

      {toolbar}
      {nodeId && <NodeHandles nodeId={nodeId} nodeName={label} selected={selected} />}
    </div>
  )
}
