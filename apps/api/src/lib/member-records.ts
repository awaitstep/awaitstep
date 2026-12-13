import type {
  InvitationItem,
  MemberPerson,
  OrgMemberItem,
  ProjectWideMember,
  ProjectWorkspaceMember,
  WorkspaceColour,
  WorkspaceInheritedMember,
  WorkspaceOwnMember,
} from '@awaitstep/ir'
import type {
  InvitationRow,
  OrgMemberListRow,
  PersonRow,
  ProjectWideRow,
  ProjectWorkspaceRow,
  WorkspaceMemberRow,
} from '@awaitstep/db'
import { memberPlaces, wideRole } from './access-records.js'
import { parseOrgRole } from './org-role.js'
import { emailFor, rolesOf, type RecordAudience } from './scope-records.js'

// The members pages' rows: the roles resolved, the email for who may read it.

function personOf(row: PersonRow, audience: RecordAudience): MemberPerson {
  const email = emailFor(row, audience)
  return {
    id: row.id,
    name: row.name,
    ...(email !== undefined ? { email } : {}),
    image: row.image,
  }
}

export function orgMemberItem(row: OrgMemberListRow, audience: RecordAudience): OrgMemberItem {
  const role = parseOrgRole(row.role)
  return { ...personOf(row, audience), role, places: memberPlaces(role, row.places) }
}

export function projectWideMember(
  row: ProjectWideRow,
  audience: RecordAudience,
): ProjectWideMember {
  // The read lists only people with a project-wide role.
  return { ...personOf(row, audience), role: wideRole(row) ?? 'project-member' }
}

export function projectWorkspaceMember(
  row: ProjectWorkspaceRow,
  audience: RecordAudience,
): ProjectWorkspaceMember {
  return {
    ...personOf(row, audience),
    workspaces: row.workspaces.map(({ id, name, colour, role }) => ({
      id,
      name,
      colour: colour as WorkspaceColour,
      role,
    })),
  }
}

export function workspaceOwnMember(
  row: WorkspaceMemberRow,
  audience: RecordAudience,
): WorkspaceOwnMember {
  const roles = rolesOf(row)
  return {
    ...personOf(row, audience),
    role: roles.workspaceRole ?? 'viewer',
    projectRole: roles.inheritedWorkspaceRole,
    lastActiveAt: row.lastActiveAt,
  }
}

export function workspaceInheritedMember(
  row: WorkspaceMemberRow,
  audience: RecordAudience,
): WorkspaceInheritedMember {
  const roles = rolesOf(row)
  return {
    ...personOf(row, audience),
    role: roles.workspaceRole ?? 'viewer',
    orgRole: roles.orgRole === 'owner' || roles.orgRole === 'admin' ? roles.orgRole : null,
    lastActiveAt: row.lastActiveAt,
  }
}

export function invitationItem(row: InvitationRow): InvitationItem {
  return {
    id: row.id,
    email: row.email,
    role: parseOrgRole(row.role),
    places: row.places.map((place) => ({
      project: place.projectName,
      workspace: place.workspaceName,
      role: place.role as InvitationItem['places'][number]['role'],
    })),
    sentAt: row.createdAt,
  }
}
