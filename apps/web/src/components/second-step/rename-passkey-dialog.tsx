import { useState, type ChangeEvent, type SubmitEvent } from 'react'
import { stripUnsafeText, type AccountPasskey } from '@awaitstep/ir'
import { useRenamePasskey } from '../../data/dashboard/second-step'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { ModalDialog } from '../ui/modal-dialog'
import { failureText } from '../../lib/action-toast'

interface RenamePasskeyDialogProps {
  passkey: AccountPasskey
  /** The new name, once it is saved. */
  onRenamed?: (name: string) => void
}

const FORM_ID = 'rename-passkey'

/** "Rename": the passkey's name, e.g. the device it lives on. */
export function RenamePasskeyDialog({ passkey, onRenamed }: RenamePasskeyDialogProps) {
  const rename = useRenamePasskey()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(passkey.name ?? '')
  const trimmed = stripUnsafeText(name).trim()

  function handleOpenChange(next: boolean) {
    if (next) {
      rename.reset()
      setName(passkey.name ?? '')
    }
    setOpen(next)
  }

  function handleName(event: ChangeEvent<HTMLInputElement>) {
    rename.reset()
    setName(event.target.value)
  }

  function handleCancel() {
    setOpen(false)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (trimmed === '') return
    rename.mutate(
      { id: passkey.id, name: trimmed },
      {
        onSuccess: () => {
          onRenamed?.(trimmed)
          setOpen(false)
        },
      },
    )
  }

  return (
    <ModalDialog
      open={open}
      onOpenChange={handleOpenChange}
      size="sm"
      title="Rename passkey"
      trigger={
        <Button type="button" size="sm" variant="outline">
          Rename
        </Button>
      }
      actions={
        <>
          <Button type="button" variant="ghost" onClick={handleCancel}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} loading={rename.isPending} disabled={trimmed === ''}>
            Save
          </Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit}>
        <FormField
          label="Name"
          hint="For you, to tell your passkeys apart."
          error={failureText(rename.error, 'Couldn’t rename the passkey.')}
        >
          <Input value={name} onChange={handleName} maxLength={60} autoFocus />
        </FormField>
      </form>
    </ModalDialog>
  )
}
