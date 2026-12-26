import { useId, useState, type SubmitEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { useEditKey } from '../../data/dashboard/api-keys'
import { failureLine } from '../../lib/action-toast'
import type { KeySlugs } from '../../lib/dashboard-api'
import type { ApiKey, KeyExpiry, KeyPermissions } from '../../types/dashboard/api-keys'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { ModalDialog } from '../ui/modal-dialog'
import { Tile } from '../ui/tile'
import { ExpiryField } from './parts/expiry-field'
import { expiryOf, sameExpiry } from './parts/key-expiry'
import { describeGrantCount, samePermissions } from './parts/key-permissions'
import { KeyReaches } from './parts/key-reaches'
import { PermissionGrid } from './parts/permission-grid'

interface EditKeyDialogProps {
  /** Where the key is managed: the page it opened from. */
  slugs: KeySlugs
  apiKey: ApiKey
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
}

/** "Edit CI deploys": when a working key expires and what it may do. The key itself stays the same. */
export function EditKeyDialog({ slugs, apiKey, onClose, onCloseAutoFocus }: EditKeyDialogProps) {
  const formId = useId()
  const edit = useEditKey(slugs)
  const [current] = useState(() => expiryOf(apiKey.expiresAt))
  const [expires, setExpires] = useState<KeyExpiry>(current)
  const [permissions, setPermissions] = useState(apiKey.permissions)

  const newExpiry = sameExpiry(expires, current) ? undefined : expires
  const newPermissions = samePermissions(apiKey.level, permissions, apiKey.permissions)
    ? undefined
    : permissions
  const changed = newExpiry !== undefined || newPermissions !== undefined

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  function handleExpires(next: KeyExpiry) {
    setExpires(next)
    edit.reset()
  }

  function handlePermissions(next: KeyPermissions) {
    setPermissions(next)
    edit.reset()
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    edit.mutate(
      { key: apiKey, expires: newExpiry, permissions: newPermissions },
      { onSuccess: onClose },
    )
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      size="xl"
      leading={
        <Tile tone="warn" size="lg">
          <KeyRound />
        </Tile>
      }
      title={`Edit ${apiKey.name}`}
      description="The key itself stays the same."
      footerStart={
        <span className="text-2xs text-muted-foreground">
          {describeGrantCount(apiKey.level, permissions)}
        </span>
      }
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={!changed || edit.isPending}>
            Save changes
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit}>
        <fieldset disabled={edit.isPending} className="flex flex-col gap-5">
          {edit.error && (
            <Banner tone="warn">{failureLine(edit.error, 'Couldn’t save the key.')}</Banner>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_260px]">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-foreground">Where it works</span>
              <div className="flex min-h-9 items-center">
                <KeyReaches apiKey={apiKey} />
              </div>
            </div>
            <FormField label="Expires">
              <ExpiryField value={expires} current={current} onChange={handleExpires} />
            </FormField>
          </div>
          <PermissionGrid
            level={apiKey.level}
            value={permissions}
            onChange={handlePermissions}
            // A key acts with its owner's access: someone else can only take permissions away.
            {...(!apiKey.mine && {
              ceiling: apiKey.permissions,
              note: `Only ${apiKey.createdByName || 'the person this key belongs to'} can add permissions. To add them yourself, regenerate the key first.`,
            })}
          />
        </fieldset>
      </form>
    </ModalDialog>
  )
}
