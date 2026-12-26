import { useState } from 'react'
import { useWorkspaceAccount } from '../../data/dashboard/project-connections'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { failureLine } from '../../lib/action-toast'
import { Button } from '../ui/button'
import { Bone } from '../ui/skeletons'
import { AccountSettingCard } from '../connections/account-setting-card'
import { workspaceAccountText } from '../connections/account-choices'
import { useWorkspaceScope } from '../workspaces/use-workspace-scope'
import { WorkspaceAccountDialog } from './workspace-account-dialog'

interface WorkspaceAccountRowProps {
  slugs: WorkspaceSlugs
}

/**
 * Workspace Settings → General: where the workspace deploys, from its
 * own read. The picker fetches the accounts it offers when it opens.
 */
export function WorkspaceAccountRow({ slugs }: WorkspaceAccountRowProps) {
  const scope = useWorkspaceScope(slugs)
  // The project's admins (and the org's owners and admins) change it, as the API checks.
  const canManage = scope?.project.viewerCan.manageSettings.allowed === true
  const workspace = scope?.workspace.workspace
  const summary = useWorkspaceAccount(slugs)
  const [open, setOpen] = useState(false)
  const current = summary.data

  function handleOpen() {
    setOpen(true)
  }

  function handleClose() {
    setOpen(false)
  }

  let body
  if (summary.isError) {
    body = (
      <span className="text-status-error">
        {failureLine(summary.error, 'Couldn’t load the account.')}
      </span>
    )
  } else if (!current) {
    body = <Bone className="h-5 w-40 rounded" />
  } else {
    body = <span className="font-medium text-foreground">{workspaceAccountText(current)}</span>
  }

  const action =
    canManage && current ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label="Change where this workspace deploys"
        onClick={handleOpen}
      >
        Change
      </Button>
    ) : undefined

  return (
    <>
      <AccountSettingCard title="Deploys to" action={action}>
        {body}
      </AccountSettingCard>
      {open && workspace && current && (
        <WorkspaceAccountDialog
          slugs={slugs}
          workspace={{ workspaceId: workspace.id, name: workspace.name, ...current }}
          onClose={handleClose}
        />
      )}
    </>
  )
}
