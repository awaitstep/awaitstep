import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApi } from '../../contexts/api-client-context'
import { actionToast } from '../../lib/action-toast'
import { itemPageKey } from '../../lib/workflows/item-page-cache'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'

interface BindingTestDatabaseProps {
  workflowId: string
  bindingName: string
  /** One is saved. Its address is never sent back, so only that much is known. */
  isSet: boolean
  readOnly: boolean
}

/** The line under a binding that test sessions reach through a database of its own. */
export function BindingTestDatabase({
  workflowId,
  bindingName,
  isSet,
  readOnly,
}: BindingTestDatabaseProps) {
  const [open, setOpen] = useState(false)

  function handleOpen() {
    setOpen(true)
  }

  return (
    <div className="flex items-center gap-2 pl-[18px]">
      <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
        {isSet ? 'Test database set' : 'No test database'}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={readOnly}
        onClick={handleOpen}
        aria-label={`${isSet ? 'Change' : 'Set'} the test database of ${bindingName}`}
        className={cn(
          'h-6 shrink-0 rounded-full px-2 text-2xs',
          isSet
            ? 'text-muted-foreground hover:text-foreground'
            : 'border-primary-ink/40 text-primary-ink hover:bg-primary-ink/10 hover:text-primary-ink',
        )}
      >
        {isSet ? 'Change' : 'Set test database'}
      </Button>
      {open && (
        <TestDatabaseDialog
          workflowId={workflowId}
          bindingName={bindingName}
          isSet={isSet}
          onOpenChange={setOpen}
        />
      )}
    </div>
  )
}

interface TestDatabaseDialogProps {
  workflowId: string
  bindingName: string
  isSet: boolean
  onOpenChange: (open: boolean) => void
}

function TestDatabaseDialog({
  workflowId,
  bindingName,
  isSet,
  onOpenChange,
}: TestDatabaseDialogProps) {
  const api = useApi()
  const queryClient = useQueryClient()
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<'save' | 'remove' | null>(null)

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    setValue(event.target.value)
    setError(null)
  }

  async function write(kind: 'save' | 'remove', change: () => Promise<void>, done: string) {
    setPending(kind)
    try {
      await change()
      await queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) })
      actionToast.success(done)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save the test database.')
      setPending(null)
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    // The dialog is drawn inside the canvas: its submit is nobody else's.
    event.stopPropagation()
    const connectionString = value.trim()
    if (!connectionString) {
      setError('Enter a connection string.')
      return
    }
    await write(
      'save',
      () => api.setTestDatabase(workflowId, bindingName, connectionString),
      `Test database set for ${bindingName}`,
    )
  }

  async function handleRemove() {
    await write(
      'remove',
      () => api.removeTestDatabase(workflowId, bindingName),
      `Test database removed from ${bindingName}`,
    )
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <form onSubmit={handleSubmit} className="contents">
          <DialogHeader>
            <DialogTitle>
              Test database for <span className="font-mono">{bindingName}</span>
            </DialogTitle>
            <DialogDescription>
              Must be reachable from your AwaitStep server. Test runs change real data.
            </DialogDescription>
          </DialogHeader>
          <FormField
            label="Connection string"
            id="test-database-connection"
            error={error}
            hint={isSet ? 'Saved. Enter a new one to replace it.' : undefined}
          >
            <Input
              type="password"
              value={value}
              onChange={handleChange}
              placeholder="postgres://user:password@host:5432/database"
              autoComplete="off"
              spellCheck={false}
            />
          </FormField>
          <DialogFooter>
            {isSet && (
              <Button
                type="button"
                variant="ghost"
                className="mr-auto text-destructive hover:text-destructive"
                loading={pending === 'remove'}
                disabled={pending !== null}
                onClick={handleRemove}
              >
                Remove
              </Button>
            )}
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={pending === 'save'} disabled={pending !== null}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
