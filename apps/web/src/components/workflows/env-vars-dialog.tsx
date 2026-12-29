import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import type { AskedVariables } from '../../lib/workflows/env-vars'
import { EnvVarsForm } from './env-vars-form'

interface EnvVarsDialogProps {
  workflowId: string
  title?: string
  /** Names listed with the rest, for the person to give a value. */
  asked?: AskedVariables
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Hands focus back to what opened it. */
  returnFocus: () => void
}

/**
 * The workflow's environment variables, for the code workspace and the
 * workflow's page (the canvas shows them in a card of its own). They belong to the workflow, not to a version, so
 * this saves them on its own: no canvas Save, no Save all.
 */
export function EnvVarsDialog({
  workflowId,
  title = 'Environment variables',
  asked,
  open,
  onOpenChange,
  returnFocus,
}: EnvVarsDialogProps) {
  const [edited, setEdited] = useState(false)

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault()
    returnFocus()
  }

  // A stray click outside must not throw away what was typed (a secret, say);
  // Esc and Cancel are deliberate.
  function handleInteractOutside(event: Event) {
    if (edited) event.preventDefault()
  }

  function handleOpenChange(next: boolean) {
    if (!next) setEdited(false)
    onOpenChange(next)
  }

  function handleDone() {
    handleOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        size="xl"
        onCloseAutoFocus={handleCloseAutoFocus}
        onInteractOutside={handleInteractOutside}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Names starting with SECRET_ are encrypted.</DialogDescription>
        </DialogHeader>
        <EnvVarsForm
          workflowId={workflowId}
          asked={asked}
          onDone={handleDone}
          onEditedChange={setEdited}
        />
      </DialogContent>
    </Dialog>
  )
}
