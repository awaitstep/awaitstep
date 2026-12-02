import { resolveRoles, type RoleGrants } from '@awaitstep/ir'
import type { ApiWorkspacePerson } from '../../../lib/dashboard-api'
import type { ProjectRow, SeedDb, WorkspaceRow } from '../seed/rows'

// Who can open a workspace, projected from the seed's org, project and
// workspace grants with the API's own role rules (`resolveRoles`).

export function grantsOf(
  seed: SeedDb,
  userId: string,
  project: ProjectRow,
  workspace?: WorkspaceRow,
): RoleGrants {
  return {
    orgRole:
      seed.orgMembers.find((m) => m.orgId === project.orgId && m.userId === userId)?.role ?? null,
    projectGrant:
      seed.projectMembers.find((m) => m.projectId === project.id && m.userId === userId)?.role ??
      null,
    workspaceGrant: workspace
      ? (seed.workspaceMembers.find((m) => m.workspaceId === workspace.id && m.userId === userId)
          ?.role ?? null)
      : null,
  }
}

/** `GET /workspaces/:id/members`: org owners and admins, its own members, then the project's. */
export function workspacePeople(seed: SeedDb, workspaceId: string): ApiWorkspacePerson[] {
  const workspace = seed.workspaces.find((w) => w.id === workspaceId)
  const project = seed.projects.find((p) => p.id === workspace?.projectId)
  if (!workspace || !project) return []
  const ids = [
    ...seed.orgMembers
      .filter((m) => m.orgId === project.orgId && (m.role === 'owner' || m.role === 'admin'))
      .map((m) => m.userId),
    ...seed.workspaceMembers.filter((m) => m.workspaceId === workspace.id).map((m) => m.userId),
    ...seed.projectMembers.filter((m) => m.projectId === project.id).map((m) => m.userId),
  ]
  return [...new Set(ids)].flatMap((userId) => {
    const roles = resolveRoles(grantsOf(seed, userId, project, workspace))
    const person = seed.people.find((p) => p.id === userId)
    if (!roles.workspaceRole || !person) return []
    const orgRole = roles.orgRole === 'owner' || roles.orgRole === 'admin' ? roles.orgRole : null
    return [
      {
        id: person.id,
        name: person.name,
        email: person.email,
        image: person.image ?? null,
        role: roles.workspaceRole,
        inherited: roles.workspaceRole === roles.inheritedWorkspaceRole,
        projectRole: roles.inheritedWorkspaceRole,
        orgRole,
        lastActiveAt:
          seed.orgMembers.find((m) => m.orgId === project.orgId && m.userId === userId)
            ?.lastOpenedAt ?? null,
      },
    ]
  })
}
