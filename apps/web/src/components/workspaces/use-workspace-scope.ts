import { useWorkspacePlace } from '../../data/dashboard/place'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import type { ProjectScope, WorkspaceScope } from '../../types/dashboard/scope'

/**
 * The project and workspace a workspace page is in, as the shell resolved
 * them before the page rendered (or showed Not found); null only for the
 * moment before that arrives.
 */
export function useWorkspaceScope(slugs: WorkspaceSlugs): {
  orgName: string
  /** Org owners and admins: they run the org's settings, connections among them. */
  orgManager: boolean
  project: ProjectScope
  workspace: WorkspaceScope
} | null {
  const place = useWorkspacePlace(slugs)
  if (!place) return null
  return {
    orgName: place.org.org.name,
    orgManager: place.org.viewerCan.manageSettings.allowed,
    project: place.project,
    workspace: place.workspace,
  }
}
