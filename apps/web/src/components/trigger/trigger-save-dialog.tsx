import { useEffect } from 'react'
import { useTriggerSaveStore } from '../../stores/trigger-save-store'
import { ConfirmDialog } from '../ui/confirm-dialog'

/**
 * Asks before a save that changes how runs start (the Trigger node or its
 * entry files). Mounted once by the canvas and once by Code.
 */
export function TriggerSaveDialog() {
  const asking = useTriggerSaveStore((s) => s.asking)

  // Leaving the editor with the question open declines it: the save waiting
  // on it ends, and the next one can ask again.
  useEffect(() => () => useTriggerSaveStore.getState().answer(false), [])

  function handleOpenChange(open: boolean) {
    if (!open) useTriggerSaveStore.getState().answer(false)
  }

  function handleConfirm() {
    useTriggerSaveStore.getState().answer(true)
  }

  return (
    <ConfirmDialog
      open={asking !== null}
      onOpenChange={handleOpenChange}
      title="Change how runs start?"
      description={
        <ul className="space-y-1.5">
          {(asking ?? []).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      }
      confirmLabel="Save"
      cancelLabel="Keep editing"
      variant="warning"
      onConfirm={handleConfirm}
    />
  )
}
