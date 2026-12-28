import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { availableSlug, FIRST_PROJECT_NAME, slugify } from '@awaitstep/ir'
import { ApiError } from '../../lib/api-client'
import { assistantApi } from '../../lib/assistant/api'
import { dashboardApi } from '../../lib/dashboard-api'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useModelPickStore } from '../../stores/model-pick-store'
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
import { useProjectPlace } from './place'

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

const projectKeys = (org: string) => [
  dashKeys.projects(org),
  dashKeys.homeSummary(org),
  dashKeys.rail(org),
  dashKeys.orgs(),
  dashKeys.scope(),
]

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

/** The project's id, as the shell resolved it: a page reads and edits what it is on. */
export function useProjectId(org: string, project: string): string | null {
  return useProjectPlace({ org, project })?.project.project.id ?? null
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

/** How many addresses are tried: other people's projects, unseen here, may hold some. */
const FIRST_PROJECT_TRIES = 5

const MADE = 'A project was made meanwhile. Send your message again.'

/**
 * Makes the first project of someone who has none, for a message already
 * typed: the model names it by that message, else it has the default name. An
 * address held by a project they can't see moves on to the next.
 */
export function useCreateFirstProject(org: string) {
  const client = useQueryClient()
  return {
    // One tab at a time: the next one finds the project this one makes.
    create: (message: string): Promise<WorkspaceSlugs> =>
      oneTabAtATime(`first-project:${org}`, async () => {
        const pick = useModelPickStore.getState().picks[org]
        const named = await assistantApi.placeNames(org, message, pick).catch(() => null)
        // Made meanwhile, in another tab: that one is used.
        if ((await dashboardApi.getLandingProject(org, [])).slug !== null) throw new Error(MADE)
        const name = named?.project ?? FIRST_PROJECT_NAME
        const base = slugify(name, 'project')
        const taken = new Set<string>()
        for (let attempt = 1; ; attempt++) {
          const slug = availableSlug('project', base, (tried) => taken.has(tried))
          try {
            const made = await dashboardApi.createProject(org, { name, slug })
            const place = { org, project: made.slug, workspace: made.defaultWorkspace.slug }
            return named?.workspace ? await withWorkspace(place, named.workspace) : place
          } catch (error) {
            const held = error instanceof ApiError && error.status === 409
            if (!held || attempt === FIRST_PROJECT_TRIES) throw error
            if ((await dashboardApi.getLandingProject(org, [])).slug !== null) throw error
            taken.add(slug)
          }
        }
      }),
    /** Reads the projects again: once the page that asked is left, as it goes with that. */
    settle: () => invalidateAll(client, projectKeys(org)),
  }
}

/** Browsers only have locks on https and localhost. */
function oneTabAtATime<T>(name: string, work: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return work()
  return navigator.locks.request(`awaitstep-${name}`, work) as Promise<T>
}

/** The workspace of that name in a project just made: its Default one, or one beside it. */
async function withWorkspace(place: WorkspaceSlugs, name: string): Promise<WorkspaceSlugs> {
  const wanted = slugify(name, 'workspace')
  if (wanted === place.workspace) return place
  const slug = availableSlug('workspace', wanted, (tried) => tried === place.workspace)
  const made = await dashboardApi.createWorkspace(place, { name, slug })
  return { ...place, workspace: made.slug }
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
        [...projectKeys(org), ...throughProject(org, project), dashKeys.homeSummary(org)],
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
          dashKeys.homeSummary(org),
          // The org it moved into now shows its failures and activity.
          dashKeys.homeSummary(moved.org),
        ],
        { org, project },
      ),
  })
}
