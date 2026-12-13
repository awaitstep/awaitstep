import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { defineToast } from '../../lib/action-toast'
import { dashboardApi } from '../../lib/dashboard-api'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import type { WorkspaceRole } from '../../types/dashboard/workspaces'
import {
  toInheritedWorkspacePerson,
  toInvitation,
  toOrgMember,
  toOwnWorkspacePerson,
  toProjectPerson,
  toWorkspacesPerson,
} from './api/access'
import { dashKeys, invalidateAll } from './keys'
import { pagedList } from './paged-list'
import { useProjectId } from './projects'
import { useWorkspaceId } from './workspaces'

type WorkspaceSlugs = Required<ScopeSlugs>

/** Org Settings → Members. */
export function useOrgMembers(org: string) {
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.orgMembers(org),
      fetchPage: (cursor) => dashboardApi.listOrgMembers(org, cursor),
      toItem: toOrgMember,
    }),
  )
}

/** Pending invitations, for owners and admins. */
export function useInvitations(org: string) {
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.invitations(org),
      fetchPage: (cursor) => dashboardApi.listInvitations(org, cursor),
      toItem: toInvitation,
    }),
  )
}

/** Project settings → Members: who opens every workspace. */
export function useProjectWide(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.projectMembers(org, project, 'whole'),
      fetchPage: (cursor) => dashboardApi.listProjectWide(projectId!, cursor),
      toItem: toProjectPerson,
      enabled: projectId !== null,
    }),
  )
}

/** Project settings → Members: who opens only some workspaces. */
export function useProjectWorkspaceOnly(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.projectMembers(org, project, 'workspaces'),
      fetchPage: (cursor) => dashboardApi.listProjectWorkspaceOnly(projectId!, cursor),
      toItem: toWorkspacesPerson,
      enabled: projectId !== null,
    }),
  )
}

/** Workspace settings → Members: roles in the workspace itself. */
export function useWorkspaceOwnMembers(slugs: WorkspaceSlugs) {
  const workspaceId = useWorkspaceId(slugs)
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.workspacePeople(slugs, 'own'),
      fetchPage: (cursor) => dashboardApi.listWorkspaceOwnMembers(workspaceId!, cursor),
      toItem: toOwnWorkspacePerson,
      enabled: workspaceId !== null,
    }),
  )
}

/** Workspace settings → Members: those who open it through the project or org. */
export function useWorkspaceInheritedMembers(slugs: WorkspaceSlugs) {
  const workspaceId = useWorkspaceId(slugs)
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.workspacePeople(slugs, 'inherited'),
      fetchPage: (cursor) => dashboardApi.listWorkspaceInheritedMembers(workspaceId!, cursor),
      toItem: toInheritedWorkspacePerson,
      enabled: workspaceId !== null,
    }),
  )
}

/** Leaving the workspace: whether the project has another one to land in. */
export function useWorkspaceLeaving(slugs: WorkspaceSlugs, { enabled }: { enabled: boolean }) {
  const workspaceId = useWorkspaceId(slugs)
  return useQuery({
    queryKey: dashKeys.workspacePeople(slugs, 'leaving'),
    queryFn: () => dashboardApi.getWorkspaceLeaving(workspaceId!),
    enabled: enabled && workspaceId !== null,
  })
}

/** Who can open the workspace changes its people, the project's Members page and the scope. */
function memberKeys(slugs: WorkspaceSlugs) {
  return [
    // Workspace people live under the workspaces domain.
    dashKeys.inProject('workspaces', slugs.org, slugs.project),
    dashKeys.inProject('members', slugs.org, slugs.project),
    // Org Members lists each person's places, and the access editor reads them too.
    dashKeys.orgMembers(slugs.org),
    dashKeys.projects(slugs.org),
    // The project summary's admins and the settings tab pills follow a grant.
    dashKeys.inProject('setup', slugs.org, slugs.project),
    dashKeys.workspaceSettingsCounts(slugs),
    dashKeys.scope(),
  ]
}

/** Add member: someone in the org gets a role in this workspace. */
export function useAddWorkspaceMember(slugs: WorkspaceSlugs) {
  const client = useQueryClient()
  const workspaceId = useWorkspaceId(slugs)
  return useMutation({
    meta: { toast: { success: 'Member added', error: 'Couldn’t add the member' } },
    mutationFn: async ({ userId, role }: { userId: string; role: WorkspaceRole }) => {
      if (!workspaceId) throw new Error('The workspace has not loaded yet')
      await dashboardApi.addWorkspaceMember(workspaceId, { userId, role })
    },
    onSuccess: () => invalidateAll(client, memberKeys(slugs)),
  })
}

/** Changes the role on someone's own grant in this workspace. */
export function useSetWorkspaceRole(slugs: WorkspaceSlugs) {
  const client = useQueryClient()
  const workspaceId = useWorkspaceId(slugs)
  return useMutation({
    meta: { toast: { success: 'Role changed', error: 'Couldn’t change the role' } },
    mutationFn: async ({ userId, role }: { userId: string; role: WorkspaceRole }) => {
      if (!workspaceId) throw new Error('The workspace has not loaded yet')
      await dashboardApi.setWorkspaceRole(workspaceId, userId, role)
    },
    onSuccess: () => invalidateAll(client, memberKeys(slugs)),
  })
}

/**
 * Removes someone's own grant in this workspace. `leaving`: it was the
 * viewer's only way in, so what reads through the workspace is only marked
 * stale (the page navigates away instead of flashing Not found).
 */
export function useRemoveWorkspaceMember(slugs: WorkspaceSlugs) {
  const client = useQueryClient()
  const workspaceId = useWorkspaceId(slugs)
  return useMutation({
    meta: {
      toast: defineToast<{ userId: string; leaving: boolean }>({
        success: (v) => (v.leaving ? 'You left the workspace' : 'Member removed'),
        error: (v) => (v.leaving ? 'Couldn’t leave the workspace' : 'Couldn’t remove the member'),
      }),
    },
    mutationFn: async ({ userId }: { userId: string; leaving: boolean }) => {
      if (!workspaceId) throw new Error('The workspace has not loaded yet')
      await dashboardApi.removeWorkspaceMember(workspaceId, userId)
    },
    onSuccess: (_result, { leaving }) =>
      invalidateAll(client, memberKeys(slugs), leaving ? slugs : undefined),
  })
}
