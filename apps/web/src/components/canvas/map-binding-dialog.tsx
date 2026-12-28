import { useState } from 'react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { FormField } from '../ui/form-field'
import { failureLine } from '../../lib/action-toast'

interface MapBindingDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  bindingName: string
  bindingLabel: string
  resourceLabel?: string
  connectionName: string
  currentValue: string
  onSave: (resourceId: string) => Promise<void>
}

export function MapBindingDialog({
  open,
  onOpenChange,
  bindingName,
  bindingLabel,
  resourceLabel,
  connectionName,
  currentValue,
  onSave,
}: MapBindingDialogProps) {
  const [resourceId, setResourceId] = useState(currentValue)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  function handleOpenChange(next: boolean) {
    if (!next) {
      setResourceId(currentValue)
      setError(null)
    }
    onOpenChange(next)
  }

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    setResourceId(event.target.value)
    setError(null)
  }

  async function handleSave() {
    const value = resourceId.trim()
    if (!value) {
      setError('Enter a value.')
      return
    }
    setSaving(true)
    try {
      await onSave(value)
      handleOpenChange(false)
    } catch (err) {
      setError(failureLine(err, 'Couldn’t save the mapping.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle className="font-mono">{bindingName}</DialogTitle>
          <DialogDescription>On {connectionName}</DialogDescription>
        </DialogHeader>

        <FormField
          label={resourceLabel ?? `${bindingLabel} ID`}
          id="binding-resource-id"
          error={error}
        >
          <Input
            value={resourceId}
            onChange={handleChange}
            placeholder="From the Cloudflare dashboard"
            autoComplete="off"
            spellCheck={false}
          />
        </FormField>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button loading={saving} onClick={handleSave}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
