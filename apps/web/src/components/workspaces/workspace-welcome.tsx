import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import type { ItemKind } from '../../types/dashboard/items'
import type { ProjectScope, WorkspaceScope } from '../../types/dashboard/scope'
import { EmptyWorkspace } from './empty-workspace'

interface WorkspaceWelcomeProps {
  slugs: WorkspaceSlugs
  /** The list this welcome stands in for: its Import opens there. */
  kind: ItemKind
  project: ProjectScope
  workspace: WorkspaceScope
}

/** An empty workspace's page body on Workflows and Functions (`EmptyWorkspace`). */
export function WorkspaceWelcome({ slugs, kind, project, workspace }: WorkspaceWelcomeProps) {
  return (
    <EmptyWorkspace
      slugs={slugs}
      kind={kind}
      workspaceName={workspace.workspace.name}
      projectName={project.project.name}
      readOnly={!workspace.viewerCan.edit.allowed}
    />
  )
}
