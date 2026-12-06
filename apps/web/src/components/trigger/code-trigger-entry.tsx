import { useState } from 'react'
import { DEFAULT_TRIGGER, type WorkflowTrigger } from '@awaitstep/ir'
import { useShallow } from 'zustand/react/shallow'
import { actionToast } from '../../lib/action-toast'
import { SAVE_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { TRIGGER_VISUALS } from '../../lib/node-icon-map'
import { isTriggerNodeId, triggerIssue, triggerSummary } from '../../lib/trigger/trigger-view'
import { useIdeStore } from '../../stores/ide-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useNodeEdit, type NodeEditValue } from '../ide/node-edit-context'
import { Button } from '../ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../ui/sheet'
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
    ide.setTriggerSheetOpen(false)
  }
  return true
}

/**
 * The Trigger node in Code's Steps view: a row that opens its settings sheet,
 * or adds the node when there is none.
 */
export function CodeTriggerEntry() {
  const trigger = useWorkflowStore((s) => s.trigger)
  const edit = useNodeEdit()
  const canEdit = !!edit?.canEdit && !!edit.saveTrigger

  function handleOpen() {
    useIdeStore.getState().setTriggerSheetOpen(true)
  }

  function handleAdd() {
    if (recordTrigger(edit, DEFAULT_TRIGGER)) handleOpen()
  }

  if (!trigger) {
    if (!canEdit) return null
    return (
      <div className="border-b border-border px-2 py-1">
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
    <div className="border-b border-border px-2 py-1">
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
 * The Trigger node's settings in Code, opened from the Steps row or the
 * canvas preview. Each change is a pending edit written with Save.
 */
export function CodeTriggerSheet() {
  const { trigger, kind } = useWorkflowStore(
    useShallow((s) => ({ trigger: s.trigger, kind: s.kind })),
  )
  const open = useIdeStore((s) => s.triggerSheetOpen)
  const edit = useNodeEdit()
  // What the sheet shows while it is open: the store catches up a render
  // later (Code rebuilds it from the pending edits), which would put typed
  // text back for a frame and move the caret.
  const [draft, setDraft] = useState<WorkflowTrigger | null>(null)
  const canEdit = !!edit?.canEdit && !!edit.saveTrigger
  const shown = open && draft ? draft : trigger

  function save(next: WorkflowTrigger | null) {
    if (recordTrigger(edit, next)) setDraft(next)
  }

  function handleOpenChange(next: boolean) {
    useIdeStore.getState().setTriggerSheetOpen(next)
    if (!next) setDraft(null)
  }

  function handleRemove() {
    save(null)
    handleOpenChange(false)
  }

  function handleClose() {
    handleOpenChange(false)
  }

  if (!shown) return null

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent side="right" size="lg" layout="sectioned" {...{ [SAVE_KEYS_ATTRIBUTE]: '' }}>
        <SheetTitle className="sr-only">Trigger settings</SheetTitle>
        <SheetDescription className="sr-only">
          {canEdit ? 'Changes wait for Save.' : 'Read-only.'}
        </SheetDescription>
        <TriggerPanel
          trigger={shown}
          kind={kind}
          readOnly={!canEdit}
          onChange={save}
          onRemove={handleRemove}
          onClose={handleClose}
          embedded
        />
      </SheetContent>
    </Sheet>
  )
}
