import { useSetWorkspaceConnection } from '../../data/dashboard/project-connections'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { failureText } from '../../lib/action-toast'
import type { ProjectWorkspaceConnection } from '../../types/dashboard/project-connections'
import { useConnectAccountLink } from '../connections/connect-account-link'
import { useWorkspaceScope } from '../workspaces/use-workspace-scope'
import { ChangeWorkspaceDialog } from '../project-connections/change-workspace-dialog'

interface WorkspaceAccountDialogProps {
  slugs: WorkspaceSlugs
  workspace: Pick<ProjectWorkspaceConnection, 'workspaceId' | 'name' | 'connectionId' | 'source'>
  onClose: () => void
}

/** Workspace Settings → *Change* on Deploys to. Mounted only while open. */
export function WorkspaceAccountDialog({ slugs, workspace, onClose }: WorkspaceAccountDialogProps) {
  const setWorkspace = useSetWorkspaceConnection(slugs.org, slugs.project)
  const orgManager = useWorkspaceScope(slugs)?.orgManager === true
  const connectLink = useConnectAccountLink(slugs, orgManager)

  function handleSubmit(connectionId: string | null) {
    setWorkspace.mutate(
      { workspaceId: workspace.workspaceId, connectionId },
      { onSuccess: onClose },
    )
  }

  return (
    <ChangeWorkspaceDialog
      slugs={slugs}
      workspace={workspace}
      error={failureText(setWorkspace.error, 'Couldn’t change where it deploys.')}
      pending={setWorkspace.isPending}
      connectLink={connectLink}
      onSubmit={handleSubmit}
      onClose={onClose}
    />
  )
}
