import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { dashboardApi } from '../../lib/dashboard-api'
import type {
  NewProjectInput,
  Project,
  ProjectOverviewSummary,
  ProjectUpdate,
} from '../../types/dashboard/projects'
import type { Workspace } from '../../types/dashboard/workspaces'
import { projectFromRow, toPerson, toProject, workspaceFromRow } from './api/records'
import { collectPages } from './export-pages'
import { dashKeys, invalidateAll } from './keys'
import { projectSlugQuery } from './pickers'
import { useScope } from './workspaces'

/** Every project in the org the viewer can open, for an extension's pages. */
export function useProjects(org: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: dashKeys.projects(org),
    queryFn: (): Promise<Project[]> =>
      collectPages((cursor, limit) => dashboardApi.listProjects(org, { cursor, limit })).then(
        (rows) => rows.map(toProject),
      ),
    enabled,
  })
}

/** The project scope a URL names (or its not-found result). */
export function useProject(org: string, project: string) {
  return useScope({ org, project })
}

const projectKeys = (org: string) => [dashKeys.projects(org), dashKeys.orgs(), dashKeys.scope()]

/** Everything read through one project, for a change to its slug, org or existence. */
const throughProject = (org: string, project: string) => [
  dashKeys.inProject('workspaces', org, project),
  dashKeys.items(org, project),
  dashKeys.shared(org, project),
  dashKeys.runs(org, project),
  dashKeys.setup(org, project),
  dashKeys.inProject('keys', org, project),
  dashKeys.inProject('variables', org, project),
  dashKeys.inProject('members', org, project),
]

/** The project's id from the scope the page already resolved; a page edits what it is on. */
export function useProjectId(org: string, project: string): string | null {
  const scope = useScope({ org, project })
  return scope.data?.found ? (scope.data.project?.project.id ?? null) : null
}

/**
 * The workspaces page's three Project-wide cards, in one request. The mock
 * builds the same shape from its own lists.
 */
export function useProjectSummary(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.projectSummary(org, project),
    queryFn: async (): Promise<ProjectOverviewSummary> => {
      if (!projectId) throw new Error('The project has not loaded yet')
      const summary = await dashboardApi.getProjectSummary(org, projectId)
      return {
        admins: {
          count: summary.admins.count,
          people: summary.admins.people.map((person) => toPerson(person)),
        },
        projectKeys: summary.projectKeys,
        variables: summary.variables,
        shared: summary.shared,
      }
    },
    enabled: projectId !== null,
  })
}

/** Creates the project with its Default workspace; resolves to both, so the page can open it. */
export function useCreateProject(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Project created', error: 'Couldn’t create the project' } },
    mutationFn: async (
      input: NewProjectInput,
    ): Promise<{ project: Project; workspace: Workspace }> => {
      const name = input.name.trim()
      const slug = await client.fetchQuery(projectSlugQuery(org, name))
      const created = await dashboardApi.createProject(org, {
        name,
        slug,
        description: input.description?.trim() || undefined,
      })
      const { defaultWorkspace, ...row } = created
      return {
        project: projectFromRow(row, [
          {
            id: defaultWorkspace.id,
            slug: defaultWorkspace.slug,
            name: defaultWorkspace.name,
            colour: defaultWorkspace.colour,
          },
        ]),
        workspace: workspaceFromRow(defaultWorkspace),
      }
    },
    onSuccess: () => invalidateAll(client, projectKeys(org)),
  })
}

export function useUpdateProject(org: string, project: string) {
  const client = useQueryClient()
  const projectId = useProjectId(org, project)
  return useMutation({
    meta: { toast: { success: 'Project saved', error: 'Couldn’t save the project' } },
    mutationFn: async (update: ProjectUpdate): Promise<Project> => {
      if (!projectId) throw new Error('The project has not loaded yet')
      const row = await dashboardApi.updateProject(org, projectId, {
        name: update.name,
        slug: update.slug,
        description: update.description ?? undefined,
      })
      return projectFromRow(row)
    },
    onSuccess: (updated) =>
      invalidateAll(
        client,
        [...projectKeys(org), ...throughProject(org, project)],
        updated.slug === project ? undefined : { org, project },
      ),
  })
}

export function useDeleteProject(org: string, project: string) {
  const client = useQueryClient()
  const projectId = useProjectId(org, project)
  return useMutation({
    meta: { toast: { success: 'Project deleted', error: 'Couldn’t delete the project' } },
    mutationFn: async (): Promise<void> => {
      if (!projectId) throw new Error('The project has not loaded yet')
      await dashboardApi.deleteProject(org, projectId)
    },
    onSuccess: () =>
      invalidateAll(
        client,
        [
          ...projectKeys(org),
          ...throughProject(org, project),
          dashKeys.failing(org),
          dashKeys.homeSummary(org),
        ],
        { org, project },
      ),
  })
}

/** Moves the project to another org (one the viewer runs too); resolves to its new slugs, for the page to follow. */
export function useMoveProject(org: string, project: string) {
  const client = useQueryClient()
  const projectId = useProjectId(org, project)
  return useMutation({
    meta: { toast: { success: 'Project moved', error: 'Couldn’t move the project' } },
    mutationFn: async (to: {
      id: string
      slug: string
    }): Promise<{ org: string; project: string }> => {
      if (!projectId) throw new Error('The project has not loaded yet')
      await dashboardApi.moveProject(projectId, to.id)
      return { org: to.slug, project }
    },
    onSuccess: (moved) =>
      invalidateAll(
        client,
        [
          ...projectKeys(org),
          ...projectKeys(moved.org),
          ...throughProject(org, project),
          dashKeys.failing(org),
          dashKeys.homeSummary(org),
          // The org it moved into now shows its failures and activity.
          dashKeys.failing(moved.org),
          dashKeys.homeSummary(moved.org),
        ],
        { org, project },
      ),
  })
}
