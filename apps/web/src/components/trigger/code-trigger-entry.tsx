import { useState } from 'react'
import { DEFAULT_TRIGGER, type WorkflowTrigger } from '@awaitstep/ir'
import { useShallow } from 'zustand/react/shallow'
import { actionToast } from '../../lib/action-toast'
import { SAVE_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { TRIGGER_VISUALS } from '../../lib/node-icon-map'
import { triggerSummary } from '../../lib/trigger/trigger-view'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useNodeEdit } from '../ide/node-edit-context'
import { Button } from '../ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../ui/sheet'
import { TriggerPanel } from './trigger-panel'

/**
 * The Trigger node in Code's Steps view: a row that opens the same settings
 * as the canvas, each change a pending edit written with Save.
 */
export function CodeTriggerEntry() {
  const { trigger, kind } = useWorkflowStore(
    useShallow((s) => ({ trigger: s.trigger, kind: s.kind })),
  )
  const edit = useNodeEdit()
  const [open, setOpen] = useState(false)
  // What the sheet shows while it is open: the store catches up a render
  // later (Code rebuilds it from the pending edits), which would put typed
  // text back for a frame and move the caret.
  const [draft, setDraft] = useState<WorkflowTrigger | null>(null)
  const canEdit = !!edit?.canEdit && !!edit.saveTrigger
  const shown = open && draft ? draft : trigger

  function save(next: WorkflowTrigger | null) {
    const outcome = edit?.saveTrigger?.(next)
    if (outcome && outcome.status !== 'recorded') {
      actionToast.error('Couldn’t change the trigger', { description: outcome.reason })
      return
    }
    setDraft(next)
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) setDraft(null)
  }

  function handleOpen() {
    setOpen(true)
  }

  function handleAdd() {
    save(DEFAULT_TRIGGER)
    setOpen(true)
  }

  function handleRemove() {
    save(null)
    handleOpenChange(false)
  }

  function handleClose() {
    handleOpenChange(false)
  }

  if (!shown) {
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
          <span
            className={`flex h-5 w-5 items-center justify-center rounded ${TRIGGER_VISUALS.accent}`}
          >
            {TRIGGER_VISUALS.icon}
          </span>
          Add trigger
        </Button>
      </div>
    )
  }

  return (
    <div className="border-b border-border px-2 py-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start gap-2 text-xs"
        onClick={handleOpen}
      >
        <span
          className={`flex h-5 w-5 items-center justify-center rounded ${TRIGGER_VISUALS.accent}`}
        >
          {TRIGGER_VISUALS.icon}
        </span>
        Trigger
        <span className="ml-auto font-mono text-2xs text-muted-foreground">
          {triggerSummary(shown)}
        </span>
      </Button>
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
    </div>
  )
}
