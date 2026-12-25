import { useId, useState, type SubmitEvent } from 'react'
import { Cloud } from 'lucide-react'
import { useAccountOptions } from '../../data/dashboard/project-connections'
import type { ProjectSlugs } from '../../lib/dashboard-paths'
import { failureText } from '../../lib/action-toast'
import type { ProjectWorkspaceConnection } from '../../types/dashboard/project-connections'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { ModalDialog } from '../ui/modal-dialog'
import { Select } from '../ui/select'
import { Bone } from '../ui/skeletons'
import { Tile } from '../ui/tile'
import type { ConnectAccountLink } from '../connections/connect-account-link'
import { ConnectNewAccount } from '../connections/connect-new-account'

/** The Select's value for "follow the project default". */
const PROJECT_DEFAULT = '__default'

interface ChangeWorkspaceDialogProps {
  slugs: ProjectSlugs
  workspace: Pick<ProjectWorkspaceConnection, 'workspaceId' | 'name' | 'connectionId' | 'source'>
  error?: string
  pending: boolean
  /** Null: back to the project default. */
  onSubmit: (connectionId: string | null) => void
  /** Starts OAuth for a new account that becomes this workspace's default; absent, no button. */
  onConnectNew?: () => void
  /** The start request is out. */
  connectPending?: boolean
  /** Without `onConnectNew`: a link to the page where accounts are connected (Settings). */
  connectLink?: ConnectAccountLink | null
  onClose: () => void
}

/**
 * *Change* on a workspace's row: one of the project's accounts, or the project
 * default. Mounted only while open, so its choices are fetched when it opens.
 */
export function ChangeWorkspaceDialog({
  slugs,
  workspace,
  error,
  pending,
  onSubmit,
  onConnectNew,
  connectPending = false,
  connectLink = null,
  onClose,
}: ChangeWorkspaceDialogProps) {
  const formId = useId()
  const offered = useAccountOptions(slugs.org, slugs.project)
  const loading = !offered.data && !offered.isError
  const loadError = failureText(offered.error, 'Couldn’t load the accounts.')
  const connections = offered.data ?? []
  const [value, setValue] = useState(
    workspace.source === 'override' && workspace.connectionId
      ? workspace.connectionId
      : PROJECT_DEFAULT,
  )
  const fallback = connections.find((c) => c.isDefault)
  const options = [
    {
      value: PROJECT_DEFAULT,
      label: fallback ? `Project default (${fallback.name})` : 'Project default (none yet)',
    },
    ...connections.map((c) => ({ value: c.id, label: c.name })),
  ]

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    onSubmit(value === PROJECT_DEFAULT ? null : value)
  }

  let field
  if (loadError) {
    field = <p className="text-xs text-status-error">{loadError}</p>
  } else if (loading) {
    field = <Bone className="h-10 w-full rounded" />
  } else {
    field = (
      <FormField label="Deploys to" error={error}>
        <Select value={value} onValueChange={setValue} options={options} className="w-full" />
      </FormField>
    )
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="sm"
      leading={
        <Tile tone="warn" size="lg">
          <Cloud />
        </Tile>
      }
      title={`Where ${workspace.name} deploys`}
      description="Deploy in this workspace starts with this account chosen."
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={pending || loading || !!loadError}>
            Save
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit}>
        {field}
        {onConnectNew && (
          <div className="mt-4 flex flex-col gap-1.5 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={connectPending}
              onClick={onConnectNew}
            >
              Connect a new account
            </Button>
            <span className="text-2xs text-muted-foreground">
              A new account connected here becomes this workspace’s default.
            </span>
          </div>
        )}
        {!onConnectNew && connectLink && <ConnectNewAccount link={connectLink} />}
      </form>
    </ModalDialog>
  )
}
