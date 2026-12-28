import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { cn } from '../../lib/utils'
import { HANDLE_ID } from '../../lib/canvas/node-sides'
import { TRIGGER_VISUALS } from '../../lib/node-icon-map'
import { TRIGGER_NODE_ID, triggerIssue, triggerSummary } from '../../lib/trigger/trigger-view'
import type { FlowNode } from '../../stores/workflow-store'
import { AssistantMarkChip, useAssistantMark } from '../canvas/assistant-marks'
import { useCanvasDensity } from '../canvas/canvas-density'
import { CompactNode } from '../canvas/compact-node'
import { NodeSettingsButton } from '../canvas/node-settings-button'

/** The Trigger node: how the workflow starts. One per workflow, above the entry. */
export const TriggerNode = memo(function TriggerNode({ data, selected }: NodeProps<FlowNode>) {
  const trigger = (data as unknown as { trigger: WorkflowTrigger }).trigger
  const issue = triggerIssue(trigger)
  const density = useCanvasDensity()
  const mark = useAssistantMark(TRIGGER_NODE_ID)
  const handle = (
    <Handle
      id={HANDLE_ID.bottom}
      type="source"
      position={Position.Bottom}
      isConnectable={false}
      className="!h-[7px] !w-[7px] !rounded-full !border !border-card !bg-muted-foreground"
    />
  )

  if (density === 'compact') {
    return (
      <CompactNode
        nodeId={TRIGGER_NODE_ID}
        label="Trigger"
        detail={triggerSummary(trigger)}
        icon={TRIGGER_VISUALS.paletteIcon}
        accent={TRIGGER_VISUALS.accent}
        frame={cn(
          selected && 'border-primary-ink ring-[3px] ring-primary-ink/20',
          issue && 'border-status-error/70',
        )}
      >
        {mark && (
          <AssistantMarkChip mark={mark} className="absolute -right-3 -top-2 px-1.5 py-px" />
        )}
        {selected && (
          <span className="absolute bottom-full right-0 pb-1">
            <NodeSettingsButton />
          </span>
        )}
        {handle}
      </CompactNode>
    )
  }

  return (
    <div
      className={cn(
        'group relative w-[220px] rounded-[12px] border border-border bg-card transition-[border-color,box-shadow] duration-150 hover:shadow-[0_8px_24px_rgb(0_0_0/0.45)]',
        selected && 'border-primary-ink ring-[3px] ring-primary-ink/20',
        issue && 'border-status-error/70',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute bottom-[9px] left-0 top-[9px] w-[2px] rounded-full',
          TRIGGER_VISUALS.rail,
        )}
      />
      {issue && (
        <div
          className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-card bg-status-error"
          title={issue}
        />
      )}
      <div className="flex items-center gap-2 py-[9px] pl-3 pr-2.5">
        <div
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] [&_svg]:size-3.5',
            TRIGGER_VISUALS.accent,
          )}
        >
          {TRIGGER_VISUALS.paletteIcon}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold leading-tight text-foreground">
            Trigger
          </span>
          <span className="truncate text-2xs leading-tight text-muted-foreground">
            How runs start
          </span>
        </div>
        {mark && <AssistantMarkChip mark={mark} />}
        {selected && <NodeSettingsButton />}
      </div>
      <div className="truncate border-t border-border/60 py-1.5 pl-3 pr-2.5 font-mono text-2xs text-muted-foreground">
        {triggerSummary(trigger)}
      </div>
      {handle}
    </div>
  )
})
