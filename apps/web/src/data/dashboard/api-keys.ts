import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query'
import type { KeyTablePage } from '@awaitstep/ir'
import { dashboardApi, type KeySlugs } from '../../lib/dashboard-api'
import type {
  CreatedKey,
  KeyEditInput,
  KeyRegenerateInput,
  NewKeyInput,
} from '../../types/dashboard/api-keys'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import {
  expiresAtOf,
  toCreateKeyRequest,
  toCreatedKey,
  toKeyTable,
  toWorkspaceKeyCount,
} from './api/keys'
import { dashKeys, invalidateAll } from './keys'
import { useProjectId } from './projects'
import { useWorkspaceId } from './workspaces'
/** A keys table, a page at a time. */
function keyTable(
  queryKey: QueryKey,
  fetchPage: (cursor?: string) => Promise<KeyTablePage>,
  enabled: boolean,
) {
  return infiniteQueryOptions({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    select: (data) => toKeyTable(data.pages),
  })
}

export type KeyTableQuery = ReturnType<typeof useOrgKeys>

/** Project → access keys: the project's own keys, or the organization's that reach it. */
export function useProjectKeys(org: string, project: string, table: 'own' | 'reaching') {
  const projectId = useProjectId(org, project)
  return useInfiniteQuery(
    keyTable(
      dashKeys.projectKeys(org, project, table),
      (cursor) => dashboardApi.listProjectKeys(org, projectId!, table, cursor),
      projectId !== null,
    ),
  )
}

/** Project → access keys: how many keys each workspace has. */
export function useWorkspaceKeyCounts(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useQuery({
    queryKey: dashKeys.projectWorkspaceKeys(org, project),
    queryFn: () =>
      dashboardApi
        .countKeysByWorkspace(org, projectId!)
        .then((res) => res.data.map(toWorkspaceKeyCount)),
    enabled: projectId !== null,
  })
}

/** Revokes a project key whole (the kill-switch, for keys homed here); list + counts follow. */
export function useRevokeProjectKey(org: string, project: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Key revoked', error: 'Couldn’t revoke the key' } },
    mutationFn: async (keyId: string): Promise<void> => {
      await dashboardApi.revokeKey({ org, project }, keyId)
    },
    onSuccess: () =>
      invalidateAll(client, [
        dashKeys.inProject('keys', org, project),
        dashKeys.setup(org, project),
        dashKeys.inOrg('settings-counts', org),
        dashKeys.connectedApps(),
      ]),
  })
}

/** Drops this project's slice of a shared key (per-consumer revoke); the others keep it. */
export function useRevokeProjectKeyScope(org: string, project: string) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: { success: 'Access revoked for this project', error: 'Couldn’t revoke access' },
    },
    mutationFn: async (keyId: string): Promise<void> => {
      await dashboardApi.revokeKeyScope({ org, project }, keyId)
    },
    // The slice dropped here belongs to an org-homed multi-project bundle, so the
    // Org keys page (its Reaches column, or the row itself on the last revoke) follows too.
    onSuccess: () =>
      invalidateAll(client, [
        dashKeys.inProject('keys', org, project),
        dashKeys.setup(org, project),
        dashKeys.inOrg('settings-counts', org),
        dashKeys.orgKeys(org),
        dashKeys.connectedApps(),
      ]),
  })
}

/** Workspace settings → access keys: its own, those shared with it, or the project's. */
export function useWorkspaceKeys(slugs: Required<ScopeSlugs>, table: 'own' | 'shared' | 'project') {
  const workspaceId = useWorkspaceId(slugs)
  return useInfiniteQuery(
    keyTable(
      dashKeys.workspaceKeys(slugs, table),
      (cursor) => dashboardApi.listWorkspaceKeys(workspaceId!, table, cursor),
      workspaceId !== null,
    ),
  )
}

/** Revokes a workspace key whole (the kill-switch, for keys homed here); the counts follow. */
export function useRevokeWorkspaceKey(slugs: Required<ScopeSlugs>) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Key revoked', error: 'Couldn’t revoke the key' } },
    mutationFn: async (keyId: string): Promise<void> => {
      await dashboardApi.revokeKey(slugs, keyId)
    },
    onSuccess: () =>
      invalidateAll(client, [
        dashKeys.inProject('keys', slugs.org, slugs.project),
        dashKeys.inOrg('settings-counts', slugs.org),
        dashKeys.connectedApps(),
      ]),
  })
}

/** Drops this workspace's slice of a shared key (per-consumer revoke); the others keep it. */
export function useRevokeWorkspaceKeyScope(slugs: Required<ScopeSlugs>) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: { success: 'Access revoked for this workspace', error: 'Couldn’t revoke access' },
    },
    mutationFn: async (keyId: string): Promise<void> => {
      await dashboardApi.revokeKeyScope(slugs, keyId)
    },
    onSuccess: () =>
      invalidateAll(client, [
        dashKeys.inProject('keys', slugs.org, slugs.project),
        dashKeys.inOrg('settings-counts', slugs.org),
        dashKeys.connectedApps(),
      ]),
  })
}

/**
 * The organization's access keys (owners and admins). `enabled: false` for
 * someone who may not see them: the API refuses them (403).
 */
export function useOrgKeys(org: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useInfiniteQuery(
    keyTable(dashKeys.orgKeys(org), (cursor) => dashboardApi.listOrgKeys(org, cursor), enabled),
  )
}

export function useRevokeOrgKey(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Key revoked', error: 'Couldn’t revoke the key' } },
    mutationFn: async (keyId: string): Promise<void> => {
      await dashboardApi.revokeKey({ org }, keyId)
    },
    // A whole-revoked org key can be a multi-project bundle that reaches projects,
    // so the projects' keys lists and setup counts follow — as they do on create.
    onSuccess: () =>
      invalidateAll(client, [
        dashKeys.orgKeys(org),
        dashKeys.inOrg('keys', org),
        dashKeys.inOrg('setup', org),
        dashKeys.inOrg('settings-counts', org),
        dashKeys.connectedApps(),
      ]),
  })
}

/**
 * A key can be listed on several pages of its org, so all of them follow a
 * change to one. Nothing waits for them: a new secret shows as soon as it is there.
 */
function refreshOrgKeys(client: QueryClient, org: string): void {
  void invalidateAll(client, [
    dashKeys.inOrg('keys', org),
    dashKeys.inOrg('setup', org),
    dashKeys.orgKeys(org),
    dashKeys.inOrg('settings-counts', org),
    dashKeys.connectedApps(),
  ])
}

/** Create an access key at any level; the new key shows on its level's page. */
export function useCreateKey(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Key created', error: 'Couldn’t create the key' } },
    mutationFn: async (input: NewKeyInput): Promise<CreatedKey> => {
      const { slugs, body } = toCreateKeyRequest(org, input)
      return dashboardApi.createKey(slugs, body).then(toCreatedKey)
    },
    onSuccess: () => refreshOrgKeys(client, org),
  })
}

/** Changes when a key expires and what it may do, at the place that manages it. */
export function useEditKey(slugs: KeySlugs) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Key saved', error: 'Couldn’t save the key' } },
    mutationFn: async ({ key, expires, permissions }: KeyEditInput): Promise<void> => {
      await dashboardApi.editKey(slugs, key.id, {
        permissions,
        expiresAt: expires && expiresAtOf(expires),
        seen: { permissions: key.permissions, expiresAt: key.expiresAt },
      })
    },
    onSuccess: () => refreshOrgKeys(client, slugs.org),
  })
}

/** Gives a key a new secret, at the place that manages it; the old one stops working. */
export function useRegenerateKey(slugs: KeySlugs) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Key regenerated', error: 'Couldn’t regenerate the key' } },
    mutationFn: ({ key, expires }: KeyRegenerateInput): Promise<CreatedKey> =>
      dashboardApi
        .regenerateKey(slugs, key.id, {
          expiresAt: expires && expiresAtOf(expires),
          seen: key.prefix,
        })
        .then(toCreatedKey),
    onSuccess: () => refreshOrgKeys(client, slugs.org),
  })
}
