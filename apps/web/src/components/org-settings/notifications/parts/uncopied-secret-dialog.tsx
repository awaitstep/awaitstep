import { ConfirmDialog } from '../../../ui/confirm-dialog'

interface UncopiedSecretDialogProps {
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

/** Asked when a signing secret would go out of sight without having been copied. */
export function UncopiedSecretDialog({ onOpenChange, onConfirm }: UncopiedSecretDialogProps) {
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title="Close without copying?"
      description="You won’t see this secret again. You can make a new one later."
      confirmLabel="Close anyway"
      cancelLabel="Go back"
      variant="warning"
      onConfirm={onConfirm}
    />
  )
}
