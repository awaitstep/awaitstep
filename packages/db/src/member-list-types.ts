import type { PaginatedResult, PaginationParams } from './pagination.js'
import type {
  GrantRows,
  InvitationRow,
  OrgMemberPlace,
  ProjectGrant,
  WorkspaceChip,
  WorkspaceGrant,
} from './types.js'

/** Someone on a members page; the API decides who reads the email. */
export interface PersonRow {
  id: string
  name: string
  email: string
  image: string | null
}

export interface OrgMemberListRow extends PersonRow {
  role: string
  places: OrgMemberPlace[]
}

/** Opens every workspace of the project, through the organization or a project grant. */
export interface ProjectWideRow extends PersonRow {
  orgRole: string
  projectGrant: ProjectGrant | null
}

/** Opens some workspaces of the project: those the viewer can open too. */
export interface ProjectWorkspaceRow extends PersonRow {
  workspaces: (WorkspaceChip & { role: WorkspaceGrant })[]
}

export interface WorkspaceMemberRow extends PersonRow, GrantRows {
  lastActiveAt: string | null
}

/** The members pages' lists, by name, a page at a time; the cursor is `encodeNameCursor`'s. */
export interface MemberListReads {
  /** `seeAll`: an organization admin; anyone else reads only the people they share a place with. */
  pageOrgMembers(
    organizationId: string,
    viewerId: string,
    options: { seeAll: boolean } & PaginationParams,
  ): Promise<PaginatedResult<OrgMemberListRow>>
  pageProjectWide(
    projectId: string,
    page?: PaginationParams,
  ): Promise<PaginatedResult<ProjectWideRow>>
  pageProjectWorkspaceOnly(
    projectId: string,
    viewerId: string,
    page?: PaginationParams,
  ): Promise<PaginatedResult<ProjectWorkspaceRow>>
  /** `own`: a grant here gives them more than the project does. `inherited`: everyone else who opens it. */
  pageWorkspaceMembers(
    workspaceId: string,
    which: 'own' | 'inherited',
    page?: PaginationParams,
  ): Promise<PaginatedResult<WorkspaceMemberRow>>
  pageInvitations(
    organizationId: string,
    viewerId: string,
    now: string,
    page?: PaginationParams,
  ): Promise<PaginatedResult<InvitationRow>>
}
