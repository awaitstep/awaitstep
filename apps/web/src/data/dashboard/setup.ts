import { useQuery } from '@tanstack/react-query'
import type { WorkspaceColour } from '../../components/ui/workspace-colour'
import { dashboardApi } from '../../lib/dashboard-api'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import type {
  NewWorkspaceInherits,
  ProjectGeneral,
  ProjectRemoval,
  ProjectWelcome,
  WorkspaceGeneral,
  WorkspaceWelcome,
} from '../../types/dashboard/setup'
import { toPerson } from './api/records'
import { dashKeys } from './keys'
import { useProjectId } from './projects'
import { useWorkspaceId } from './workspaces'

// What a project's and a workspace's own pages show beside the scope: each
// section has its own request, read by the id the scope gives.

/** Project settings → General: the saved description and what deleting takes. */
export function useProjectGeneral(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.projectGeneral(org, project),
    queryFn: (): Promise<ProjectGeneral> => dashboardApi.getProjectGeneral(projectId!),
    enabled: projectId !== null,
  })
}

/** The delete confirmation's workspace names, once it opens. */
export function useProjectRemoval(org: string, project: string, { open }: { open: boolean }) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.projectRemoval(org, project),
    queryFn: (): Promise<ProjectRemoval> => dashboardApi.getProjectRemoval(projectId!),
    enabled: open && projectId !== null,
  })
}

/** A new project's welcome. */
export function useProjectWelcome(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.projectWelcome(org, project),
    queryFn: (): Promise<ProjectWelcome> => dashboardApi.getProjectWelcome(projectId!),
    enabled: projectId !== null,
  })
}

/** New workspace → "Also gets". */
export function useNewWorkspaceInherits(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.newWorkspace(org, project),
    queryFn: (): Promise<NewWorkspaceInherits> => dashboardApi.getNewWorkspace(projectId!),
    enabled: projectId !== null,
  })
}

/** Workspace settings → General. */
export function useWorkspaceGeneral(
  slugs: Required<ScopeSlugs>,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const workspaceId = useWorkspaceId(slugs)
  return useQuery({
    queryKey: dashKeys.workspaceGeneral(slugs),
    queryFn: (): Promise<WorkspaceGeneral> => dashboardApi.getWorkspaceGeneral(workspaceId!),
    enabled: enabled && workspaceId !== null,
  })
}

/** An empty workspace's welcome. */
export function useWorkspaceWelcome(slugs: Required<ScopeSlugs>) {
  const workspaceId = useWorkspaceId(slugs)
  return useQuery({
    queryKey: dashKeys.workspaceWelcome(slugs),
    queryFn: (): Promise<WorkspaceWelcome> =>
      dashboardApi.getWorkspaceWelcome(workspaceId!).then((welcome) => ({
        ...welcome,
        projectAdmins: {
          count: welcome.projectAdmins.count,
          first: welcome.projectAdmins.first.map(toPerson),
        },
        shared: {
          count: welcome.shared.count,
          first: welcome.shared.first.map((item) => ({
            ...item,
            from: { name: item.from.name, colour: item.from.colour as WorkspaceColour },
          })),
        },
      })),
    enabled: workspaceId !== null,
  })
}
