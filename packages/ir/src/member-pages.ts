import type { OrgRole, ProjectRole, WorkspaceRole } from './access.js'
import type { WorkspaceColour } from './workspaces.js'

// The members pages' rows, one shape per list.

/** Someone on a members page. */
export interface MemberPerson {
  id: string
  name: string
  /** Left out for a viewer who is not an org owner or admin. */
  email?: string
  image: string | null
}

/** One place an org member can work: a project-wide role, or a role in one workspace. */
export interface MemberPlace {
  project: { id: string; name: string; workspaceCount: number }
  workspace: { id: string; name: string } | null
  role: ProjectRole | WorkspaceRole
}

export interface OrgMemberItem extends MemberPerson {
  role: OrgRole
  /** Empty for owners and admins, who open every project. */
  places: MemberPlace[]
}

/** How someone reaches every workspace in a project. */
export type ProjectWideRole = 'owner' | 'org-admin' | 'project-admin' | 'project-member'

/** Opens every workspace of the project. */
export interface ProjectWideMember extends MemberPerson {
  role: ProjectWideRole
}

/** Opens some workspaces of the project. */
export interface ProjectWorkspaceMember extends MemberPerson {
  workspaces: { id: string; name: string; colour: WorkspaceColour; role: WorkspaceRole }[]
}

/** Holds a role in the workspace itself. */
export interface WorkspaceOwnMember extends MemberPerson {
  role: WorkspaceRole
  /** What the project gives them in every workspace; a role here is above it. */
  projectRole: WorkspaceRole | null
  lastActiveAt: string | null
}

/** Opens the workspace through the project or the organization. */
export interface WorkspaceInheritedMember extends MemberPerson {
  role: WorkspaceRole
  /** Set when their access comes from the organization. */
  orgRole: 'owner' | 'admin' | null
  lastActiveAt: string | null
}

/** A pending invitation, as the organization's Members page lists it. */
export interface InvitationItem {
  id: string
  email: string
  role: OrgRole
  /** Only places the viewer can open. */
  places: { project: string; workspace: string | null; role: ProjectRole | WorkspaceRole }[]
  sentAt: string
}
