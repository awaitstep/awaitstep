import type {
  ApiAccessRequest,
  ApiInviteDetails,
  ApiInviteView,
  ApiPendingInvite,
  ApiPersonAccess,
} from '../../../lib/dashboard-api'
import type {
  InvitationItem,
  MemberPerson,
  OrgMemberItem,
  ProjectWideMember,
  ProjectWorkspaceMember,
  WorkspaceInheritedMember,
  WorkspaceOwnMember,
} from '@awaitstep/ir'
import { initialOf, initialsOf } from '../../../lib/initials'
import type {
  AccessGrant,
  EditRequest,
  ProjectPerson,
  WorkspacesPerson,
} from '../../../types/dashboard/access'
import type {
  AcceptedInvite,
  InviteDetails,
  InviteView,
  PendingInvite,
} from '../../../types/dashboard/invites'
import type {
  Invitation,
  NewInvitesInput,
  OrgMember,
  PersonAccess,
} from '../../../types/dashboard/org-settings'
import type { Person } from '../../../types/dashboard/session'
import type {
  InheritedWorkspacePerson,
  OwnWorkspacePerson,
} from '../../../types/dashboard/workspaces'

// API responses → the records the people pages, the access editor and the
// invite pages render. The API already resolved every role; this adds what
// the pages derive (initials, nesting) and nothing else.

function person(row: MemberPerson): Person {
  const email = row.email ?? ''
  return {
    id: row.id,
    name: row.name,
    email,
    initials: initialsOf(row.name, email),
    image: row.image,
  }
}

export function toOrgMember(row: OrgMemberItem): OrgMember {
  return { person: person(row), role: row.role, places: row.places }
}

export function toPersonAccess(row: ApiPersonAccess): PersonAccess {
  return {
    person: person(row.person),
    joinedAt: row.joinedAt,
    addToProjectId: row.addToProjectId,
    projects: row.projects.map((project) => ({
      id: project.id,
      name: project.name,
      initial: initialOf(project.name),
      workspaces: project.workspaces,
    })),
    draft: {
      orgRole: row.orgRole,
      projects: { ...row.projectRoles },
      workspaces: { ...row.workspaceRoles },
    },
  }
}

/** What the editor saves, as the API takes it: the same shape. */
export function toAccessGrantBody(grant: AccessGrant): AccessGrant {
  return grant
}

export function toOwnWorkspacePerson(row: WorkspaceOwnMember): OwnWorkspacePerson {
  const { role, projectRole, lastActiveAt } = row
  return { person: person(row), role, projectRole, lastActiveAt }
}

export function toInheritedWorkspacePerson(
  row: WorkspaceInheritedMember,
): InheritedWorkspacePerson {
  const { role, orgRole, lastActiveAt } = row
  return { person: person(row), role, orgRole, lastActiveAt }
}

export function toProjectPerson(row: ProjectWideMember): ProjectPerson {
  return { person: person(row), role: row.role }
}

export function toWorkspacesPerson(row: ProjectWorkspaceMember): WorkspacesPerson {
  return { person: person(row), workspaces: row.workspaces }
}

export function toInvitation(row: InvitationItem): Invitation {
  return row
}

/** The invite dialog's input, as the API takes it: the same shape. */
export function toInvitesBody(input: NewInvitesInput): NewInvitesInput {
  return input
}

function toInviteDetails(row: ApiInviteDetails): InviteDetails {
  return {
    token: row.token,
    org: { name: row.org.name, initial: initialOf(row.org.name), logo: row.org.logo },
    invitedBy: { ...person(row.invitedBy) },
    email: row.email,
    orgRole: row.orgRole,
    place: row.place,
    sentAt: row.sentAt,
    expiresAt: row.expiresAt,
  }
}

export function toInviteView(row: ApiInviteView): InviteView {
  switch (row.state) {
    case 'gone':
      return { state: 'gone' }
    case 'expired':
      return { state: 'expired', invite: toInviteDetails(row.invite), askedForNew: row.askedForNew }
    default:
      return { state: row.state, invite: toInviteDetails(row.invite), viewerEmail: row.viewerEmail }
  }
}

export function toAcceptedInvite(row: {
  org: string
  project?: string
  workspace?: string
}): AcceptedInvite {
  return row
}

export function toPendingInvite(row: ApiPendingInvite): PendingInvite {
  return {
    token: row.token,
    org: { name: row.org.name, initial: initialOf(row.org.name) },
    invitedBy: row.invitedBy,
    orgRole: row.orgRole,
    place: row.place,
    expiresAt: row.expiresAt,
  }
}

export function toEditRequest(row: ApiAccessRequest): EditRequest {
  return { id: row.id, workspaceId: row.workspaceId, from: row.from, to: row.to, at: row.at }
}
