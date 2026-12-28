import { useRef, useState } from 'react'
import { DEFAULT_TRIGGER, type WorkflowTrigger } from '@awaitstep/ir'
import { actionToast } from '../../lib/action-toast'
import { TRIGGER_VISUALS } from '../../lib/node-icon-map'
import { isTriggerNodeId, triggerIssue, triggerSummary } from '../../lib/trigger/trigger-view'
import { useIdeStore } from '../../stores/ide-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { AssistantMarkChip, type AssistantMark } from '../canvas/assistant-marks'
import { useNodeEdit, type NodeEditValue } from '../ide/node-edit-context'
import { SettingsCard } from '../ide/settings-card'
import { Button } from '../ui/button'
import { TriggerPanel } from './trigger-panel'

/** Records a trigger change as a pending edit; false when Code refused it. */
export function recordTrigger(edit: NodeEditValue | null, next: WorkflowTrigger | null): boolean {
  const outcome = edit?.saveTrigger?.(next)
  if (outcome && outcome.status !== 'recorded') {
    actionToast.error('Couldn’t change the trigger', { description: outcome.reason })
    return false
  }
  // A removed node is no longer selected or open, so it never comes back that way.
  if (next === null) {
    const ide = useIdeStore.getState()
    if (isTriggerNodeId(ide.selectedNodeId)) ide.selectNode(null)
    ide.closeTriggerSettings()
  }
  return true
}

/**
 * The Trigger node in Code's Steps view: a row that opens its settings,
 * or adds the node when there is none.
 */
export function CodeTriggerEntry({ mark }: { mark?: AssistantMark }) {
  const trigger = useWorkflowStore((s) => s.trigger)
  const edit = useNodeEdit()
  const canEdit = !!edit?.canEdit && !!edit.saveTrigger

  // The row, not its button: adding swaps the button under the settings it opens.
  const rowRef = useRef<HTMLDivElement>(null)

  function handleOpen() {
    if (rowRef.current) useIdeStore.getState().toggleTriggerSettings(rowRef.current, 'right')
  }

  function handleAdd() {
    if (recordTrigger(edit, DEFAULT_TRIGGER)) handleOpen()
  }

  if (!trigger) {
    if (!canEdit) return null
    return (
      <div ref={rowRef} className="border-b border-border px-2 py-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2 text-xs"
          onClick={handleAdd}
        >
          <TriggerIcon />
          Add trigger
        </Button>
      </div>
    )
  }

  const issue = triggerIssue(trigger)
  return (
    <div ref={rowRef} className="border-b border-border px-2 py-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start gap-2 text-xs"
        onClick={handleOpen}
        title={issue ?? undefined}
      >
        <TriggerIcon />
        Trigger
        {issue && (
          <span
            role="img"
            aria-label={issue}
            className="h-1.5 w-1.5 rounded-full bg-status-error"
          />
        )}
        <span className="ml-auto font-mono text-2xs text-muted-foreground">
          {triggerSummary(trigger)}
        </span>
        {mark && <AssistantMarkChip mark={mark} />}
      </Button>
    </div>
  )
}

function TriggerIcon() {
  return (
    <span className={`flex h-5 w-5 items-center justify-center rounded ${TRIGGER_VISUALS.accent}`}>
      {TRIGGER_VISUALS.icon}
    </span>
  )
}

/**
 * The Trigger node's settings in Code, beside whichever control opened them:
 * the Steps row, the folded side bar or the canvas preview.
 */
export function CodeTriggerSettings() {
  const trigger = useWorkflowStore((s) => s.trigger)
  const opened = useIdeStore((s) => s.triggerSettings)
  if (!trigger || !opened) return null
  return <TriggerSettingsCard trigger={trigger} {...opened} />
}

function TriggerSettingsCard({
  trigger,
  anchor,
  side,
}: {
  trigger: WorkflowTrigger
  anchor: HTMLElement
  side: 'right' | 'bottom'
}) {
  const kind = useWorkflowStore((s) => s.kind)
  const edit = useNodeEdit()
  // What the card shows while it is open: the store catches up a render
  // later (Code rebuilds it from the pending edits), which would put typed
  // text back for a frame and move the caret.
  const [draft, setDraft] = useState<WorkflowTrigger | null>(null)
  const canEdit = !!edit?.canEdit && !!edit.saveTrigger

  function handleChange(next: WorkflowTrigger) {
    if (recordTrigger(edit, next)) setDraft(next)
  }

  function handleClose() {
    useIdeStore.getState().closeTriggerSettings()
  }

  function handleRemove() {
    recordTrigger(edit, null)
    handleClose()
  }

  return (
    <SettingsCard
      anchor={anchor}
      title="Trigger settings"
      readOnly={!canEdit}
      side={side}
      align="start"
      onClose={handleClose}
    >
      <TriggerPanel
        trigger={draft ?? trigger}
        kind={kind}
        readOnly={!canEdit}
        onChange={handleChange}
        onRemove={handleRemove}
        onClose={handleClose}
      />
    </SettingsCard>
  )
}
