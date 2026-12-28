import { queryOptions, keepPreviousData, useQuery } from '@tanstack/react-query'
import { dashboardApi } from '../../lib/dashboard-api'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { coloured, toGiver, withInitial } from './api/pickers'
import { toPerson } from './api/records'
import { dashKeys } from './keys'
import { useProjectId } from './projects'
import { useWorkspaceId } from './workspaces'

// What each switcher, picker and dialog draws, asked for when it opens.

interface Asked {
  enabled?: boolean
}

export function useSwitcherOrgs({ enabled = true }: Asked = {}) {
  return useQuery({
    queryKey: dashKeys.switcherOrgs(),
    queryFn: () => dashboardApi.listSwitcherOrgs().then((res) => res.data.map(withInitial)),
    enabled,
  })
}

export function useSwitcherProjects(org: string, { enabled = true }: Asked = {}) {
  return useQuery({
    queryKey: dashKeys.switcherProjects(org),
    queryFn: () => dashboardApi.listSwitcherProjects(org).then((res) => res.data.map(withInitial)),
    enabled,
  })
}

/** The organization's projects to pick from, by name. */
export function useProjectOptions(org: string, { enabled = true }: Asked = {}) {
  return useQuery({
    queryKey: dashKeys.projectOptions(org),
    queryFn: () => dashboardApi.listProjectOptions(org).then((res) => res.data),
    enabled,
  })
}

export const buildPlacesQuery = (org: string) =>
  queryOptions({
    queryKey: dashKeys.buildPlaces(org),
    queryFn: () => dashboardApi.listBuildPlaces(org),
  })

/** Where the Assistant can build for the viewer. */
export function useBuildPlaces(org: string, { enabled = true }: Asked = {}) {
  return useQuery({ ...buildPlacesQuery(org), enabled })
}

/** Where an invitation can place someone. */
export function useInvitePlaces(org: string) {
  return useQuery({
    queryKey: dashKeys.invitePlaces(org),
    queryFn: () => dashboardApi.listInvitePlaces(org).then((res) => res.data),
  })
}

/** The project the org's API keys page links to: the last one opened that is still there. */
export function useLandingProject(org: string, recent: string[], { enabled = true }: Asked = {}) {
  return useQuery({
    queryKey: dashKeys.landingProject(org, recent),
    queryFn: () => dashboardApi.getLandingProject(org, recent).then((res) => res.slug),
    enabled,
  })
}

/** The slug a new project with this name would get. */
export function projectSlugQuery(org: string, name: string) {
  return {
    queryKey: dashKeys.projectSlug(org, name),
    queryFn: () => dashboardApi.getProjectSlug(org, name).then((res) => res.slug),
    staleTime: 0,
  }
}

export function useProjectSlug(org: string, name: string) {
  return useQuery({
    ...projectSlugQuery(org, name),
    enabled: name !== '',
    placeholderData: keepPreviousData,
  })
}

/** The access editor's "Add person". */
export function useOrgPeople(org: string, { enabled = true }: Asked = {}) {
  return useQuery({
    queryKey: dashKeys.orgPeople(org),
    queryFn: () => dashboardApi.listPeopleOptions(org).then((res) => res.data.map(toPerson)),
    enabled,
  })
}

/** Who to ask on a page kept to owners and admins; empty for someone with no place yet. */
export function useOrgAdmins(org: string, { enabled = true }: Asked = {}) {
  return useQuery({
    queryKey: dashKeys.orgAdmins(org),
    queryFn: () => dashboardApi.listOrgAdmins(org).then((res) => res.data.map(toGiver)),
    enabled,
  })
}

export function useWorkspaceCards(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.workspaceCards(org, project),
    queryFn: () =>
      dashboardApi.listWorkspaceCards(projectId!).then((res) => res.data.map(coloured)),
    enabled: projectId !== null,
  })
}

export function useSwitcherWorkspaces(
  org: string,
  project: string,
  { enabled = true }: Asked = {},
) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.switcherWorkspaces(org, project),
    queryFn: () =>
      dashboardApi.listSwitcherWorkspaces(projectId!).then((res) => res.data.map(coloured)),
    enabled: enabled && projectId !== null,
  })
}

export function useMenuWorkspaces(org: string, project: string, { enabled = true }: Asked = {}) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.menuWorkspaces(org, project),
    queryFn: () =>
      dashboardApi.listMenuWorkspaces(projectId!).then((res) => res.data.map(coloured)),
    enabled: enabled && projectId !== null,
  })
}

/** The project's workspaces to pick from, oldest first. */
export function useWorkspaceOptions(org: string, project: string, { enabled = true }: Asked = {}) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.workspaceOptions(org, project),
    queryFn: () => dashboardApi.listWorkspaceOptions(projectId!).then((res) => res.data),
    enabled: enabled && projectId !== null,
  })
}

/** New workspace → Choose people now. */
export function useNewWorkspacePeople(org: string, project: string, { enabled }: Asked) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.newWorkspacePeople(org, project),
    queryFn: () =>
      dashboardApi.listNewWorkspacePeople(projectId!).then((res) => res.data.map(toPerson)),
    enabled: enabled && projectId !== null,
  })
}

/** Add people on a project: everyone, and how each stands to it. */
export function useProjectCandidates(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.projectCandidates(org, project),
    queryFn: () => dashboardApi.listProjectCandidates(projectId!).then((res) => res.data),
    enabled: projectId !== null,
  })
}

/** Add people on a workspace: everyone, and how each stands to it. */
export function useWorkspaceCandidates(slugs: Required<ScopeSlugs>) {
  const workspaceId = useWorkspaceId(slugs)
  return useQuery({
    queryKey: dashKeys.workspaceCandidates(slugs),
    queryFn: () => dashboardApi.listWorkspaceCandidates(workspaceId!).then((res) => res.data),
    enabled: workspaceId !== null,
  })
}

/** The organizations a project can move to. */
export function useMoveOrgs(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.moveOrgs(org, project),
    queryFn: () => dashboardApi.listMoveOrgs(projectId!).then((res) => res.data),
    enabled: projectId !== null,
  })
}
