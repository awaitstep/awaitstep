import { useState, type ReactNode } from 'react'
import { KeyRound } from 'lucide-react'
import type { CreatedKey } from '../../types/dashboard/api-keys'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { ModalDialog } from '../ui/modal-dialog'
import { SecretReveal } from '../ui/secret-reveal'
import { Tile } from '../ui/tile'
import { GrantSummary } from './parts/grant-summary'

interface KeySecretDialogProps {
  title: string
  description: string
  /** The size of the form; the secret's step is always `md`. */
  size: 'md' | 'xl'
  /** The form's footer. */
  footerStart?: ReactNode
  actions: ReactNode
  /** The form that makes the key. */
  children: ReactNode
  /** The key is being made: the form is locked and the dialog stays, or its secret would never be seen. */
  busy: boolean
  /** The key once it is made: its secret takes the form's place. */
  created: CreatedKey | null
  /** Names the secret's field. */
  secretLabel: string
  /** Above the secret. */
  secretIntro?: ReactNode
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
}

/** A dialog that ends in a new key's secret, shown once: closing it uncopied asks first. */
export function KeySecretDialog({
  title,
  description,
  size,
  footerStart,
  actions,
  children,
  busy,
  created,
  secretLabel,
  secretIntro,
  onClose,
  onCloseAutoFocus,
}: KeySecretDialogProps) {
  const [copied, setCopied] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)

  function handleClose() {
    if (busy) return
    if (created && !copied) setConfirmClose(true)
    else onClose()
  }

  function handleOpenChange(open: boolean) {
    if (!open) handleClose()
  }

  function handleCopied() {
    setCopied(true)
  }

  return (
    <>
      <ModalDialog
        open
        onOpenChange={handleOpenChange}
        onCloseAutoFocus={onCloseAutoFocus}
        size={created ? 'md' : size}
        leading={
          <Tile tone="warn" size="lg">
            <KeyRound />
          </Tile>
        }
        title={title}
        description={description}
        footerStart={
          created
            ? copied && (
                <span className="text-2xs text-status-success">
                  Key copied. You can close this.
                </span>
              )
            : footerStart
        }
        actions={
          created ? (
            <Button type="button" onClick={handleClose}>
              Done
            </Button>
          ) : (
            actions
          )
        }
      >
        {created ? (
          <div className="flex flex-col gap-4">
            {secretIntro}
            <SecretReveal
              label={secretLabel}
              value={created.secret}
              warning="Copy it now. You won’t see it again."
              onCopied={handleCopied}
            >
              <GrantSummary level={created.key.level} value={created.key.permissions} />
            </SecretReveal>
          </div>
        ) : (
          <fieldset disabled={busy} className="contents">
            {children}
          </fieldset>
        )}
      </ModalDialog>
      {confirmClose && (
        <ConfirmDialog
          open
          onOpenChange={setConfirmClose}
          title="Close without copying?"
          description="You won’t see this key again. If you lose it, regenerate it."
          confirmLabel="Close anyway"
          cancelLabel="Go back"
          variant="warning"
          onConfirm={onClose}
        />
      )}
    </>
  )
}
