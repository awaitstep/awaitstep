import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { defineToast, upstreamToast } from '../../lib/action-toast'
import { dashboardApi } from '../../lib/dashboard-api'
import type {
  NewProjectConnectionInput,
  ProjectWorkspaceConnection,
  WorkspaceAccount,
} from '../../types/dashboard/project-connections'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { dashKeys, invalidateAll } from './keys'
import { pagedList } from './paged-list'
import { useProjectId } from './projects'
import { useWorkspaceId } from './workspaces'
import { ITEM_PAGES_KEY } from '../../lib/workflows/item-page-cache'

type WorkspaceSlugs = Required<ScopeSlugs>

// A project's Cloudflare accounts (23a–23c). On the API they're read and
// changed by the project's id, which the scope read gives.

/**
 * What a change to a project's accounts reaches: its page and Add connection
 * (under the org's connections key), the "Cloudflare connected" setup step,
 * items' own pages (what is live where), and the old pages' connection list.
 */
function projectConnectionKeys(org: string, project: string) {
  return [
    dashKeys.connections(org),
    dashKeys.setup(org, project),
    ITEM_PAGES_KEY,
    LEGACY_CONNECTIONS,
  ]
}

const LEGACY_CONNECTIONS = ['connections']

/** The accounts card (23a): its rows a page at a time, and the totals the first page brings. */
export function useProjectAccounts(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useInfiniteQuery({
    queryKey: dashKeys.projectConnections(org, project, 'accounts'),
    queryFn: ({ pageParam }) => dashboardApi.listProjectAccounts(projectId!, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: projectId !== null,
    select: (data) => ({
      rows: data.pages.flatMap((page) => page.data),
      totals: data.pages[0]?.totals ?? null,
    }),
  })
}

/** *Where workspaces deploy*: where each workspace deploys; empty while the project has no account. */
export function useWorkspaceAccounts(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.projectConnections(org, project, 'workspaces'),
      fetchPage: (cursor) => dashboardApi.listWorkspaceAccounts(projectId!, cursor),
      toItem: (row: ProjectWorkspaceConnection) => row,
      enabled: projectId !== null,
    }),
  )
}

/** A dialog's own read, made when it opens. */
function useProjectRead<T>(
  org: string,
  project: string,
  part: string,
  read: (projectId: string) => Promise<T>,
  enabled = true,
) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.projectConnections(org, project, part),
    queryFn: () => read(projectId!),
    enabled: enabled && projectId !== null,
  })
}

/** Where a workspace deploys: the accounts it may be set to. */
export function useAccountOptions(org: string, project: string) {
  return useProjectRead(org, project, 'options', (id) =>
    dashboardApi.listAccountOptions(id).then((res) => res.data),
  )
}

/** The project's default: its accounts, then the organization's it may add. */
export function useDefaultAccountOptions(org: string, project: string) {
  return useProjectRead(org, project, 'default-options', (id) =>
    dashboardApi.listDefaultAccountOptions(id).then((res) => res.data),
  )
}

/** Add connection's *In {org}* list (23b); waits until that tab shows. */
export function useAddableAccounts(org: string, project: string, enabled: boolean) {
  return useProjectRead(
    org,
    project,
    'addable',
    (id) => dashboardApi.listAddableAccounts(id).then((res) => res.data),
    enabled,
  )
}

/** Removing an account: the workspaces that go back to the default, and what is live on it. */
export function useAccountRemoval(org: string, project: string, connectionId: string | null) {
  return useProjectRead(
    org,
    project,
    `removal-of-${connectionId}`,
    (id) => dashboardApi.getAccountRemoval(id, connectionId!),
    connectionId !== null,
  )
}

/** Project settings: the account it deploys to. */
export function useDefaultAccount(org: string, project: string) {
  return useProjectRead(org, project, 'default', (id) => dashboardApi.getDefaultAccount(id))
}

/** Where one workspace deploys: its settings row and its page before it has workflows. */
export function useWorkspaceAccount(slugs: WorkspaceSlugs, { enabled = true } = {}) {
  const workspaceId = useWorkspaceId(slugs)
  return useQuery({
    queryKey: dashKeys.connectionSummary(slugs.org, slugs.project, workspaceId ?? undefined),
    queryFn: (): Promise<WorkspaceAccount> => dashboardApi.getWorkspaceAccount(workspaceId!),
    enabled: enabled && workspaceId !== null,
  })
}

/** The mutations' common shape: each call is addressed by the project's id. */
function useProjectMutation<V>(
  org: string,
  project: string,
  toast: {
    success: string | ((v: V) => string)
    error: string | ((v: V, error: unknown) => string)
  },
  call: (projectId: string, variables: V) => Promise<unknown>,
) {
  const client = useQueryClient()
  const projectId = useProjectId(org, project)
  return useMutation({
    meta: { toast: defineToast<V>(toast) },
    mutationFn: async (variables: V): Promise<void> => {
      if (!projectId) throw new Error('The project isn’t loaded yet')
      await call(projectId, variables)
    },
    onSuccess: () => invalidateAll(client, projectConnectionKeys(org, project)),
  })
}

export function useAddProjectConnections(org: string, project: string) {
  return useProjectMutation<string[]>(
    org,
    project,
    {
      success: (ids) => (ids.length === 1 ? 'Account added' : `${ids.length} accounts added`),
      error: (ids) => (ids.length === 1 ? 'Couldn’t add the account' : 'Couldn’t add the accounts'),
    },
    (projectId, ids) => dashboardApi.addProjectConnections(org, projectId, ids),
  )
}

/** Connect a new account: on the API the token is checked with Cloudflare before anything is stored. */
export function useCreateProjectConnection(org: string, project: string) {
  return useProjectMutation<NewProjectConnectionInput>(
    org,
    project,
    { success: 'Account connected', error: upstreamToast('Couldn’t connect the account') },
    (projectId, input) =>
      dashboardApi.createProjectConnection(org, projectId, {
        name: input.name.trim(),
        accountId: input.accountId.trim(),
        token: input.token.trim(),
        makeDefault: input.makeDefault,
      }),
  )
}

export function useReplaceProjectConnectionToken(org: string, project: string) {
  return useProjectMutation<{ connectionId: string; token: string; accountId?: string }>(
    org,
    project,
    { success: 'Token replaced', error: upstreamToast('Couldn’t replace the token') },
    (projectId, v) =>
      dashboardApi.replaceProjectConnectionToken(
        org,
        projectId,
        v.connectionId,
        v.token.trim(),
        v.accountId?.trim() || undefined,
      ),
  )
}

/** Renames an account the project owns. */
export function useRenameProjectConnection(org: string, project: string) {
  return useProjectMutation<{ connectionId: string; name: string }>(
    org,
    project,
    { success: 'Account renamed', error: 'Couldn’t rename the account' },
    (projectId, v) =>
      dashboardApi.renameProjectConnection(org, projectId, v.connectionId, v.name.trim()),
  )
}

export function useRemoveProjectConnection(org: string, project: string) {
  return useProjectMutation<string>(
    org,
    project,
    { success: 'Account removed', error: 'Couldn’t remove the account' },
    (projectId, connectionId) => dashboardApi.removeProjectConnection(org, projectId, connectionId),
  )
}

export function useSetDefaultConnection(org: string, project: string) {
  return useProjectMutation<string>(
    org,
    project,
    { success: 'Default account changed', error: 'Couldn’t change the default account' },
    (projectId, connectionId) =>
      dashboardApi.setProjectDefaultConnection(org, projectId, connectionId),
  )
}

export function useSetWorkspaceConnection(org: string, project: string) {
  return useProjectMutation<{ workspaceId: string; connectionId: string | null }>(
    org,
    project,
    { success: 'Workspace account changed', error: 'Couldn’t change where it deploys' },
    (projectId, v) =>
      dashboardApi.setWorkspaceConnection(org, projectId, v.workspaceId, v.connectionId),
  )
}
