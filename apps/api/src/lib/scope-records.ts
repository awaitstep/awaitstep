import {
  isOrgAdmin,
  orgCapabilities,
  projectCapabilities,
  resolveRoles,
  workspaceCapabilities,
  type Capabilities,
  type OrgCapability,
  type OrgRole,
  type ProjectCapability,
  type ProjectRole,
  type WorkspaceCapability,
  type WorkspaceRole,
} from '@awaitstep/ir'
import type {
  GrantRows,
  OrgMemberSummary,
  OrgOverview,
  OrgListing,
  ProjectListItem,
  ProjectOverview,
  ScopeProjectRow,
  ScopeRows,
  ScopeSlugs,
  ScopeWorkspaceRow,
  WorkspaceOverview,
  WorkspacePersonRow,
} from '@awaitstep/db'
import { parseOrgRole } from './org-role.js'
import { personOf } from './sharing.js'

// What the dashboard reads for each level of `/{org}/{project}/{workspace}`:
// the row, its counts and lists, and what the caller may do there. Roles are
// resolved here, by @awaitstep/ir, from the membership rows each read
// returned alongside the row.

export interface MemberRecord {
  id: string
  name: string
  /** Left out for a viewer who is not an org owner or admin, except their own. */
  email?: string
  image: string | null
  role: OrgRole
}

/** Someone who can open a workspace, with their effective role there and where it comes from. */
export interface WorkspacePersonRecord {
  id: string
  name: string
  /** Left out for a viewer who is not an org owner or admin, except their own. */
  email?: string
  image: string | null
  role: WorkspaceRole
  /** The role comes from the project or org, not a grant in the workspace itself. */
  inherited: boolean
  /** The role the project alone gives them; a grant counts only above it. */
  projectRole: WorkspaceRole | null
  /** Org owners and admins open every workspace through the org. */
  orgRole: 'owner' | 'admin' | null
  lastActiveAt: string | null
}

export interface LockRecord {
  setBy: { id: string; name: string }
  setAt: string
}

export interface OrgRecord {
  id: string
  slug: string
  name: string
  logo: string | null
  createdAt: string
  /** The caller's role in it. */
  role: OrgRole
  /** Projects the caller can open. */
  projectCount: number
  memberCount: number
  viewerCan: Capabilities<OrgCapability>
}

/** One org on the caller's list (`GET /orgs`): the record plus their own grants and its health. */
export interface OrgListingRecord extends OrgRecord {
  /** Their first two grants there (single workspaces first, each oldest first), then how many more; none for an owner or admin. */
  grants: {
    first: (
      | { kind: 'workspace'; name: string; role: WorkspaceRole }
      | { kind: 'project'; name: string; role: ProjectRole }
    )[]
    more: number
  }
  /** Over the workspaces they can open: failing workflows and the last run. */
  health: { failing: number; lastRunAt: string | null }
}

/** The org as the scope names it: what every page under it needs, no counts. */
export type OrgScopeRecord = Pick<OrgRecord, 'id' | 'slug' | 'name' | 'logo' | 'role' | 'viewerCan'>

export type ProjectScopeRecord = Pick<
  ProjectRecord,
  'id' | 'slug' | 'name' | 'lock' | 'viewerRole' | 'viewerCan'
>

export type WorkspaceScopeRecord = Pick<
  WorkspaceRecord,
  | 'id'
  | 'projectId'
  | 'slug'
  | 'name'
  | 'colour'
  | 'lock'
  | 'inheritedLock'
  | 'viewerRole'
  | 'viewerCan'
>

export interface ProjectRecord {
  id: string
  organizationId: string
  slug: string
  name: string
  description: string | null
  createdAt: string
  updatedAt: string
  /** The workspaces the caller can open. */
  workspaces: ProjectOverview['workspaces']
  health: ProjectOverview['health']
  lock: LockRecord | null
  /** Who can open a workspace the caller can open. */
  members: MemberRecord[]
  /** Null for someone who reaches the project through a workspace grant alone. */
  viewerRole: ProjectRole | null
  viewerCan: Capabilities<ProjectCapability>
}

export interface WorkspaceRecord {
  id: string
  projectId: string
  slug: string
  name: string
  description: string | null
  colour: string
  createdAt: string
  updatedAt: string
  createdBy: { id: string; name: string } | null
  lock: LockRecord | null
  /** The project's lock, which covers this workspace too. */
  inheritedLock: { fromName: string; lock: LockRecord } | null
  counts: WorkspaceOverview['counts']
  members: WorkspacePersonRecord[]
  viewerRole: WorkspaceRole
  viewerCan: Capabilities<WorkspaceCapability>
}

export interface NotFoundRecord {
  kind: 'organization' | 'project' | 'workspace'
  slug: string
  parent: { name: string; slug: string } | null
}

export type ScopeResponse =
  | {
      found: true
      org: OrgScopeRecord
      project?: ProjectScopeRecord
      workspace?: WorkspaceScopeRecord
    }
  | { found: false; notFound: NotFoundRecord }

export function emailFor<T extends { id: string; email: string | null }>(
  row: T,
  audience: RecordAudience,
): string | undefined {
  if (!audience.withEmails && row.id !== audience.viewerId) return undefined
  return row.email ?? undefined
}

function memberRecord(row: OrgMemberSummary, audience: RecordAudience): MemberRecord {
  const email = emailFor(row, audience)
  return {
    id: row.id,
    name: row.name,
    ...(email !== undefined ? { email } : {}),
    image: row.image,
    role: parseOrgRole(row.role),
  }
}

/** The roles a set of membership rows resolves to. */
export function rolesOf(rows: GrantRows) {
  return resolveRoles({
    orgRole: rows.orgRole === null ? null : parseOrgRole(rows.orgRole),
    projectGrant: rows.projectGrant,
    workspaceGrant: rows.workspaceGrant,
  })
}

/** Someone on a workspace's Overview: who they are there, not how they came by it. */
export type WorkspaceFaceRecord = Pick<
  WorkspacePersonRecord,
  'id' | 'name' | 'email' | 'image' | 'role' | 'inherited'
>

export function workspaceFaceRecord(
  row: Omit<WorkspacePersonRow, 'lastActiveAt'>,
  audience: RecordAudience,
): WorkspaceFaceRecord {
  const roles = rolesOf(row)
  // The read lists only people who can open the workspace, so the role is never null.
  const role = roles.workspaceRole ?? 'viewer'
  const email = emailFor(row, audience)
  return {
    id: row.id,
    name: row.name,
    ...(email !== undefined ? { email } : {}),
    image: row.image,
    role,
    inherited: role === roles.inheritedWorkspaceRole,
  }
}

export function workspacePersonRecord(
  row: WorkspacePersonRow,
  audience: RecordAudience = { withMembers: true, withEmails: true, viewerId: row.id },
): WorkspacePersonRecord {
  const roles = rolesOf(row)
  return {
    ...workspaceFaceRecord(row, audience),
    projectRole: roles.inheritedWorkspaceRole,
    orgRole: roles.orgRole === 'owner' || roles.orgRole === 'admin' ? roles.orgRole : null,
    lastActiveAt: row.lastActiveAt,
  }
}

export function lockRecord(
  lockedBy: string | null,
  lockedAt: string | null,
  name: string | null,
): LockRecord | null {
  // On is `locked_at`, as every check in the database reads it; the setter
  // may be unknown (no row on record, or left the org), never the lock.
  if (!lockedAt) return null
  return { setBy: personOf(lockedBy, name), setAt: lockedAt }
}

export function orgScopeRecord(row: ScopeRows['org']): OrgScopeRecord {
  const role = parseOrgRole(row.viewerRole)
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    logo: row.logo,
    role,
    viewerCan: orgCapabilities(role, row.projectCount),
  }
}

export function orgRecord(row: OrgOverview): OrgRecord {
  return {
    ...orgScopeRecord(row),
    createdAt: row.createdAt,
    projectCount: row.projectCount,
    memberCount: row.memberCount,
  }
}

export function orgListingRecord(row: OrgListing): OrgListingRecord {
  return {
    ...orgRecord(row),
    grants: {
      first: row.grants.first.map((g) =>
        g.kind === 'workspace'
          ? { kind: g.kind, name: g.name, role: g.role as WorkspaceRole }
          : { kind: g.kind, name: g.name, role: g.role as ProjectRole },
      ),
      more: row.grants.more,
    },
    health: row.health,
  }
}

/**
 * What the caller is: a key never gets the member roster (names and emails);
 * a session only gets other people's addresses when it is an org owner or admin.
 */
export interface RecordAudience {
  withMembers: boolean
  withEmails: boolean
  viewerId: string | null
}

/** A session that may see every address. */
export function forSession(viewerId: string, orgRole: OrgRole | null): RecordAudience {
  return { withMembers: true, withEmails: orgRole !== null && isOrgAdmin(orgRole), viewerId }
}

export const FOR_KEY: RecordAudience = {
  withMembers: false,
  withEmails: false,
  viewerId: null,
}

export function projectRecord(
  row: ProjectListItem & Partial<Pick<ProjectOverview, 'members'>>,
  audience: RecordAudience = FOR_KEY,
): ProjectRecord {
  return {
    ...projectScopeRecord(row),
    organizationId: row.organizationId,
    description: row.description,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    workspaces: row.workspaces,
    health: row.health,
    members: audience.withMembers ? (row.members ?? []).map((m) => memberRecord(m, audience)) : [],
  }
}

export function projectScopeRecord(row: ScopeProjectRow): ProjectScopeRecord {
  const roles = rolesOf(row.viewer)
  const lock = lockRecord(row.lockedBy, row.lockedAt, row.lockedByName)
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    lock,
    viewerRole: roles.projectRole,
    viewerCan: projectCapabilities(
      roles.projectRole,
      { ownLock: lock !== null, lockedWorkspaces: row.lockedWorkspaces },
      roles.orgRole,
    ),
  }
}

export function workspaceRecord(
  row: WorkspaceOverview,
  audience: RecordAudience = FOR_KEY,
): WorkspaceRecord {
  return {
    ...workspaceScopeRecord(row),
    description: row.description,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdBy: row.createdBy ? { id: row.createdBy, name: row.createdByName ?? 'Someone' } : null,
    counts: row.counts,
    members: audience.withMembers ? row.members.map((m) => workspacePersonRecord(m, audience)) : [],
  }
}

export function workspaceScopeRecord(row: ScopeWorkspaceRow): WorkspaceScopeRecord {
  const roles = rolesOf(row.viewer)
  // The read hides workspaces the caller cannot open, so the role is never null.
  const workspaceRole = roles.workspaceRole ?? 'viewer'
  const lock = lockRecord(row.lockedBy, row.lockedAt, row.lockedByName)
  // The project's locker is not joined here; the lock's presence is what the rules need.
  const inheritedLock = row.projectLockedAt
    ? {
        fromName: row.projectName,
        lock: { setBy: { id: '', name: '' }, setAt: row.projectLockedAt },
      }
    : null
  return {
    id: row.id,
    projectId: row.projectId,
    slug: row.slug,
    name: row.name,
    colour: row.colour,
    lock,
    inheritedLock,
    viewerRole: workspaceRole,
    viewerCan: workspaceCapabilities(workspaceRole, {
      ownLock: lock !== null,
      lockedByProject: inheritedLock ? inheritedLock.fromName : null,
      isLastWorkspace: row.siblings === 1,
      // Callers are recorded now, but a workspace delete does not refuse on
      // them: the caller warning is advisory (workflow delete, unshare).
      sharedInUse: false,
    }),
  }
}

/**
 * The response for `GET /scope`. A level that was asked for and did not
 * match — or that the caller may not open — is reported with its parent's
 * name, so the page can say "no workspace `x` in Project 101"; a non-member
 * reads the org as missing.
 */
export function toScopeResponse(rows: ScopeRows | null, slugs: ScopeSlugs): ScopeResponse {
  if (!rows) {
    return { found: false, notFound: { kind: 'organization', slug: slugs.org, parent: null } }
  }
  const org = orgScopeRecord(rows.org)
  if (slugs.project === undefined) return { found: true, org }
  if (!rows.project) {
    return {
      found: false,
      notFound: {
        kind: 'project',
        slug: slugs.project,
        parent: { name: org.name, slug: org.slug },
      },
    }
  }
  const project = projectScopeRecord(rows.project)
  if (slugs.workspace === undefined) return { found: true, org, project }
  if (!rows.workspace) {
    return {
      found: false,
      notFound: {
        kind: 'workspace',
        slug: slugs.workspace,
        parent: { name: project.name, slug: project.slug },
      },
    }
  }
  return { found: true, org, project, workspace: workspaceScopeRecord(rows.workspace) }
}
