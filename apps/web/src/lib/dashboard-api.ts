import type {
  AlertKind,
  AlertRule,
  AlertRuleOptions,
  ChannelDetails,
  ChannelFields,
  ChannelKind,
  ChannelList,
  ChannelMessageRow,
  ChannelRemoval,
} from '@awaitstep/ir'
import type {
  Allowed,
  OrgCapability,
  OrgRole,
  ProjectCapability,
  ProjectRole,
  WorkspaceCapability,
  WorkspaceColour,
  WorkspaceRole,
  KeyLevel,
  KeyPermissions,
  ScopeLevel,
  AuditFilter,
  AuditPage,
  InboxPage,
  BuildPlace,
  RailMarkers,
  ReleaseList,
  ConnectionAccount,
  ConnectionSummary,
  HomeProject,
  InvitationItem,
  InvitePlace,
  MenuWorkspace,
  MoveItemList,
  MoveOrgOption,
  MoveTargets,
  NewWorkspaceInherits,
  OrgAdminOption,
  OrgMemberItem,
  ProjectWideMember,
  ProjectWorkspaceMember,
  WorkspaceInheritedMember,
  WorkspaceOwnMember,
  PersonOption,
  PlaceOption,
  ProjectCandidate,
  ProjectAddress,
  ProjectGeneral,
  ProjectRemoval,
  ProjectWelcome,
  SharedWithItem,
  SwitcherOrg,
  SwitcherProject,
  SwitcherWorkspace,
  WorkspaceCandidate,
  WorkspaceCardData,
  WorkspaceGeneral,
  WorkspaceItemList,
  WorkspaceWelcome,
  AccountOption,
  AccountRemoval,
  AddableAccount,
  DefaultAccount,
  DefaultAccountOption,
  MarketplaceCard,
  MarketplaceFilters,
  OrgAccountCard,
  ProjectAccountsPage,
  ProjectWorkspaceConnection,
  AccountExport,
  AccountSession,
  ConnectedApp,
  AccountProfile,
  AccountSignIn,
  SecondStep,
  KeyTablePage,
  RunHour,
  ItemCallers,
  ItemUnshareImpact,
  NameSwitchChanges,
  NameSwitchDone,
  NameSwitchOffer,
} from '@awaitstep/ir'
import type { ListPage } from '../data/dashboard/paged-list'
import type { WorkspaceAccount } from '../types/dashboard/project-connections'
import type { ProjectAccessChoice } from '../types/dashboard/access'
import {
  request,
  type PaginatedResponse,
  type RunSummary,
  type WorkflowSummary,
} from './api-client'
import type { ChannelHome } from './channel-home'
import { apiPath } from './api-path'
import type { ActivityItem } from '../types/dashboard/activity'

// The dashboard's calls, addressed by the slugs its URLs carry rather than
// by the org store: `GET /scope`, the workspace routes, and the project,
// workflow and run routes with their workspace filters.

export type ApiCapabilities<C extends string> = Record<C, Allowed>

/**
 * One address in a project's or workspace's invite reply: ids and expiry only for org owners
 * and admins (who manage invitations); anyone else gets the address alone, sent or already invited.
 */
export interface PlaceInviteReply {
  email: string
  id?: string
  expiresAt?: string
}

export interface ApiMember {
  id: string
  name: string
  /** Left out unless the viewer is an org owner or admin (or this is their own row). */
  email?: string
  image: string | null
  role: OrgRole
}

/** Someone who can open a workspace, with their effective role there and where it comes from. */
export interface ApiWorkspacePerson {
  id: string
  name: string
  /** Left out unless the viewer is an org owner or admin (or this is their own row). */
  email?: string
  image: string | null
  role: WorkspaceRole
  inherited: boolean
  projectRole: WorkspaceRole | null
  orgRole: 'owner' | 'admin' | null
  lastActiveAt: string | null
}

export interface ApiPersonAccess {
  person: { id: string; name: string; email?: string; image: string | null }
  joinedAt: string
  orgRole: OrgRole
  addToProjectId: string | null
  projects: { id: string; name: string; workspaces: ApiWorkspaceChip[] }[]
  projectRoles: Record<string, ProjectRole>
  workspaceRoles: Record<string, WorkspaceRole>
}

export interface ApiAccessGrant {
  orgRole: OrgRole
  projects: { projectId: string; role: ProjectRole }[]
  workspaces: { workspaceId: string; role: WorkspaceRole }[]
}

export interface ApiInviteDetails {
  token: string
  org: { name: string; slug: string; logo: string | null }
  invitedBy: { id: string; name: string; email: string; image: string | null }
  email: string
  orgRole: OrgRole
  place:
    | { kind: 'workspace'; name: string; projectName: string; role: WorkspaceRole }
    | { kind: 'project'; name: string; role: ProjectRole }
    | null
  sentAt: string
  expiresAt: string
}

export type ApiInviteView =
  | { state: 'open'; invite: ApiInviteDetails; viewerEmail: string }
  | { state: 'declined'; invite: ApiInviteDetails; viewerEmail: string }
  | { state: 'wrong-account'; invite: ApiInviteDetails; viewerEmail: string }
  | { state: 'expired'; invite: ApiInviteDetails; askedForNew: boolean }
  | { state: 'gone' }

export interface ApiPendingInvite {
  token: string
  org: { name: string; slug: string; logo: string | null }
  invitedBy: string
  orgRole: OrgRole
  place: ApiInviteDetails['place']
  expiresAt: string
}

export interface ApiAccessRequest {
  id: string
  workspaceId: string
  from: { id: string; name: string }
  to: { id: string; name: string }
  status: 'pending' | 'approved' | 'declined'
  at: string
}

export interface ApiLock {
  setBy: { id: string; name: string }
  setAt: string
}

export interface ApiOrg {
  id: string
  slug: string
  name: string
  logo: string | null
  createdAt: string
  role: OrgRole
  projectCount: number
  memberCount: number
  viewerCan: ApiCapabilities<OrgCapability>
}

/** One org on the session's list (`GET /orgs`): its own grants and health beside the record. */
export interface ApiOrgListing extends ApiOrg {
  /** The first two of the caller's own grants, then how many more; none for an owner or admin. */
  grants: {
    first: (
      | { kind: 'workspace'; name: string; role: WorkspaceRole }
      | { kind: 'project'; name: string; role: ProjectRole }
    )[]
    more: number
  }
  health: { failing: number; lastRunAt: string | null }
}

export interface ApiWorkspaceChip {
  id: string
  slug: string
  name: string
  colour: WorkspaceColour
}

export interface ApiProject {
  id: string
  organizationId: string
  slug: string
  name: string
  description: string | null
  createdAt: string
  updatedAt: string
  workspaces: ApiWorkspaceChip[]
  health: { workflows: number; deployed: number; failing: number; lastRunAt: string | null }
  lock: ApiLock | null
  /** Who can open a workspace the caller can open, with their org role. */
  members: ApiMember[]
  /** Null for someone who reaches the project through a workspace grant alone. */
  viewerRole: ProjectRole | null
  viewerCan: ApiCapabilities<ProjectCapability>
}

export interface ApiWorkspace {
  id: string
  projectId: string
  slug: string
  name: string
  description: string | null
  colour: WorkspaceColour
  createdAt: string
  updatedAt: string
  createdBy: { id: string; name: string } | null
  lock: ApiLock | null
  inheritedLock: { fromName: string; lock: ApiLock } | null
  counts: {
    workflows: number
    deployed: number
    functions: number
    sharedOut: number
    runs24h: number
    failing: number
    lastRunAt: string | null
  }
  members: ApiWorkspacePerson[]
  viewerRole: WorkspaceRole
  viewerCan: ApiCapabilities<WorkspaceCapability>
}

/** A workspace as stored, which create and update answer with. */
export interface ApiWorkspaceRow {
  id: string
  projectId: string
  slug: string
  name: string
  description: string | null
  colour: WorkspaceColour
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

export interface ApiProjectRow {
  id: string
  organizationId: string
  slug: string
  name: string
  description: string | null
  createdAt: string
  updatedAt: string
}

export type ApiScopeOrg = Pick<ApiOrg, 'id' | 'slug' | 'name' | 'logo' | 'role' | 'viewerCan'>

export type ApiScopeProject = Pick<
  ApiProject,
  'id' | 'slug' | 'name' | 'lock' | 'viewerRole' | 'viewerCan'
>

export type ApiScopeWorkspace = Pick<
  ApiWorkspace,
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

/** What a URL's slugs name: marks, locks and what the viewer may do there, never a page's data. */
export type ApiScope =
  | {
      found: true
      org: ApiScopeOrg
      project?: ApiScopeProject
      workspace?: ApiScopeWorkspace
    }
  | {
      found: false
      notFound: {
        kind: 'organization' | 'project' | 'workspace'
        slug: string
        parent: { name: string; slug: string } | null
      }
    }

/** A workflow's share to its project; null while it is not shared. */
export interface ApiSharing {
  sharedAt: string
  sharedBy: { id: string; name: string }
}

/** An item shared to the project, as the Workflows & functions and "Shared with" lists read it. */
export interface ApiSharedItem extends ApiSharing {
  id: string
  name: string
  kind: 'workflow' | 'script'
  version: number | null
  from: { id: string; slug: string; name: string; colour: WorkspaceColour }
  usedBy: { id: string; slug: string; name: string; colour: WorkspaceColour }[]
  /** Whether the viewer can open its workspace (sharing shows metadata, not the item). */
  canOpen: boolean
  unshare: { allowed: boolean; reason?: string }
}

export interface ApiWorkspaceRun extends RunSummary {
  workflowName: string
  kind: 'workflow' | 'script'
}

export interface ApiRunPage {
  data: ApiWorkspaceRun[]
  nextCursor: string | null
  counts: { all: number; succeeded: number; failed: number; running: number }
  /** With `workflowId`: its last 24 hours, oldest first. */
  byHour?: RunHour[]
}

export interface ApiFailing {
  workflow: { id: string; name: string; kind: 'workflow' | 'script' }
  project: { slug: string; name: string }
  workspace: { slug: string; name: string; colour: WorkspaceColour }
  run: RunSummary
}

export interface ApiOrgHomeSummary {
  projects: number
  deployed: number
  failing: { count: number; first: ApiFailing | null }
  /** Recent activity: up to five deploys, failures and shares, newest first. */
  activity: ActivityItem[]
}

export interface ApiProjectSummary {
  admins: { count: number; people: { id: string; name: string; image: string | null }[] }
  projectKeys: number
  variables: { total: number; own: number; inherited: number; first: string[] }
  shared: {
    count: number
    first: {
      id: string
      name: string
      kind: 'workflow' | 'script'
      from: { id: string; slug: string; name: string; colour: WorkspaceColour }
    }[]
  }
}

export interface ApiWorkspaceOverview {
  description: string | null
  firstInProject: boolean
  counts: Omit<ApiWorkspace['counts'], 'failing' | 'lastRunAt'>
  /** The last 24 hours' runs, oldest first. */
  runsByHour: RunHour[]
  people: Pick<ApiWorkspacePerson, 'id' | 'name' | 'email' | 'image' | 'role' | 'inherited'>[]
  needsAttention: {
    item: { id: string; name: string; kind: 'workflow' | 'script' }
    run: {
      id: string
      workflowId: string
      status: string
      createdAt: string
      error: string | null
    } | null
    failures: number
    total: number
  }[]
  recent: {
    id: string
    workflowId: string
    workflowName: string
    kind: 'workflow' | 'script'
    status: string
    createdAt: string
    /** When it last changed; a finished run's end, so Recent runs can say how long it took. */
    updatedAt: string
  }[]
  shared: {
    out: { id: string; name: string }[]
    in: {
      id: string
      name: string
      kind: 'workflow' | 'script'
      from: { id: string; slug: string; name: string; colour: WorkspaceColour }
    }[]
  }
}

export interface ApiWorkspaceSettingsCounts {
  members: number
  keys: number
  variables: number
}

export interface ApiResourceCounts {
  installedNodes: number
  variables: number
}

export interface ApiRunFilter {
  result?: 'succeeded' | 'failed' | 'running'
  period?: '24h' | '7d' | '30d'
  search?: string
  /** One workflow's runs in the workspace. */
  workflowId?: string
  cursor?: string
  limit?: number
}

interface ProjectSlugs {
  org: string
  project: string
}

interface WorkspaceSlugs extends ProjectSlugs {
  workspace: string
}

export interface AlertRuleChange {
  version: string | null
  steps: string[][]
  off: boolean
}

function query(params: object): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params) as [string, string | number | undefined][]) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ''
}

/** Where a connection is used, as `POST`/`PATCH /connections` take it. */
export interface ApiConnectionProjects {
  allProjects?: boolean
  projectIds?: string[]
}

/** A key as `/api-keys` lists it (B3): its level, grid and where it reaches; never the secret. */
/** What the create dialog shows of the key `POST /api-keys` made; `key` is the secret, once. */
export interface ApiCreatedKey {
  name: string
  level: KeyLevel
  permissions: KeyPermissions
  key: string
}

export interface ApiWorkspaceKeyCount {
  workspace: { id: string; slug: string; name: string; colour: string }
  count: number
}

/** A variable as `/env-vars` lists it (B4): its level read off its columns, a secret's value masked. */
export interface ApiVariableRow {
  id: string
  level: ScopeLevel
  organizationId: string
  projectId: string | null
  workspaceId: string | null
  name: string
  value: string
  isSecret: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
}

/** An org-wide row with how many projects the viewer can open set the name themselves. */
export interface ApiOrgVariableRow extends ApiVariableRow {
  overriddenIn: number
  reach: ApiVariableReach
}

/** Where a project's or org's variable applies; `blocked` are the places with their own value. */
export interface ApiVariableReach {
  all: boolean
  places: { id: string; slug: string; name: string }[]
  blocked: string[]
}

export interface ApiVariableSource {
  level: ScopeLevel
  id: string
  name: string | null
}

/** `/env-vars/resolved` at a project: each name once, the project's value over the org's. */
export interface ApiResolvedProjectVariable extends ApiVariableRow {
  setAt: ApiVariableSource
  overriddenIn: { id: string; slug: string; name: string; colour: string }[]
  reach: ApiVariableReach | null
}

/** `/env-vars/resolved` at a workspace: each name once, the closest level winning. */
export interface ApiResolvedWorkspaceVariable extends ApiVariableRow {
  source: ApiVariableSource
  overrides: 'project' | 'organization' | null
}

export interface ApiVariablePage {
  data: ApiVariableRow[]
  nextCursor: string | null
}

export interface ApiOrgVariablePage {
  data: ApiOrgVariableRow[]
  nextCursor: string | null
}

export type ApiVariableReachInput = { all: true } | { ids: string[] }

/** Where a key call is addressed: the level's slugs. */
export interface KeySlugs {
  org: string
  project?: string
  workspace?: string
  /** In place of its slug. */
  workspaceId?: string
}

/** What `POST /oauth/cloudflare/start` is sent: where the account goes. */
export interface OAuthStartBody {
  org: string
  project?: string
  workspace?: string
  workspaceId?: string
  connection?: string
}

export const dashboardApi = {
  getScope(slugs: { org: string; project?: string; workspace?: string }): Promise<ApiScope> {
    return request(apiPath`/scope` + query(slugs))
  },

  listOrgs(): Promise<{ data: ApiOrgListing[] }> {
    return request('/orgs')
  },

  /** The org home's failing count and first row (the list lives behind the tile) and its recent activity. */
  getOrgHomeSummary(org: string): Promise<ApiOrgHomeSummary> {
    return request(apiPath`/orgs/${org}/home-summary`)
  },

  /** The workspaces page's three Project-wide cards. */
  getProjectSummary(org: string, projectId: string): Promise<ApiProjectSummary> {
    return request(apiPath`/projects/${projectId}/summary` + query({ org }))
  },

  /** The workspace Overview, in one request. */
  getWorkspaceOverview(workspaceId: string): Promise<ApiWorkspaceOverview> {
    return request(apiPath`/workspaces/${workspaceId}/overview`)
  },

  /** Workspace Settings' tab pills, without opening a tab. */
  getWorkspaceSettingsCounts(workspaceId: string): Promise<ApiWorkspaceSettingsCounts> {
    return request(apiPath`/workspaces/${workspaceId}/settings-counts`)
  },

  /** Resources' tab pills. */
  getResourceCounts(org: string): Promise<ApiResourceCounts> {
    return request(apiPath`/resources/counts` + query({ org }))
  },

  listProjects(
    org: string,
    page?: { cursor?: string; limit?: number },
  ): Promise<PaginatedResponse<ApiProject>> {
    return request(apiPath`/projects` + query({ org, ...page }))
  },

  createProject(
    org: string,
    data: { name: string; slug: string; description?: string },
  ): Promise<ApiProjectRow & { defaultWorkspace: ApiWorkspaceRow }> {
    return request(apiPath`/projects` + query({ org }), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  updateProject(
    org: string,
    id: string,
    data: { name?: string; slug?: string; description?: string },
  ): Promise<ApiProjectRow> {
    return request(apiPath`/projects/${id}` + query({ org }), {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
  },

  deleteProject(org: string, id: string): Promise<{ ok: true }> {
    return request(apiPath`/projects/${id}` + query({ org }), { method: 'DELETE' })
  },

  setProjectLock(org: string, id: string, locked: boolean): Promise<{ lock: ApiLock | null }> {
    return request(apiPath`/projects/${id}/lock` + query({ org }), {
      method: 'PUT',
      body: JSON.stringify({ locked }),
    })
  },

  listWorkspaces(slugs: ProjectSlugs): Promise<{ data: ApiWorkspace[] }> {
    return request(apiPath`/workspaces` + query(slugs))
  },

  createWorkspace(
    slugs: ProjectSlugs,
    data: {
      name: string
      slug?: string
      colour?: WorkspaceColour
      description?: string
      members?: { userId: string; role: WorkspaceRole }[]
    },
  ): Promise<ApiWorkspaceRow> {
    return request(apiPath`/workspaces` + query(slugs), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  moveProject(id: string, organizationId: string): Promise<{ ok: true }> {
    return request(apiPath`/projects/${id}/move`, {
      method: 'POST',
      body: JSON.stringify({ organizationId }),
    })
  },

  // People and access (session only)
  listOrgMembers(org: string, cursor?: string): Promise<ListPage<OrgMemberItem>> {
    return request('/org-page/members' + query({ org, cursor }))
  },

  /** Who opens every workspace of the project. */
  listProjectWide(projectId: string, cursor?: string): Promise<ListPage<ProjectWideMember>> {
    return request(apiPath`/projects/${projectId}/page/members/whole` + query({ cursor }))
  },

  /** Who opens only some of its workspaces. */
  listProjectWorkspaceOnly(
    projectId: string,
    cursor?: string,
  ): Promise<ListPage<ProjectWorkspaceMember>> {
    return request(apiPath`/projects/${projectId}/page/members/workspaces` + query({ cursor }))
  },

  listWorkspaceOwnMembers(
    workspaceId: string,
    cursor?: string,
  ): Promise<ListPage<WorkspaceOwnMember>> {
    return request(apiPath`/workspaces/${workspaceId}/page/members/own` + query({ cursor }))
  },

  listWorkspaceInheritedMembers(
    workspaceId: string,
    cursor?: string,
  ): Promise<ListPage<WorkspaceInheritedMember>> {
    return request(apiPath`/workspaces/${workspaceId}/page/members/inherited` + query({ cursor }))
  },

  getWorkspaceLeaving(workspaceId: string): Promise<{ opensAnother: boolean }> {
    return request(apiPath`/workspaces/${workspaceId}/page/members/leaving`)
  },

  getPersonAccess(org: string, userId: string, add?: string): Promise<ApiPersonAccess> {
    return request(apiPath`/members/${userId}/access` + query({ org, add }))
  },

  saveAccess(org: string, userId: string, grant: ApiAccessGrant): Promise<{ ok: true }> {
    return request(apiPath`/members/${userId}/access` + query({ org }), {
      method: 'PUT',
      body: JSON.stringify(grant),
    })
  },

  removeFromOrg(org: string, userId: string): Promise<{ ok: true }> {
    return request(apiPath`/members/${userId}` + query({ org }), { method: 'DELETE' })
  },

  addWorkspaceMember(
    workspaceId: string,
    data: { userId: string; role: WorkspaceRole },
  ): Promise<unknown> {
    return request(apiPath`/workspaces/${workspaceId}/members`, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** 21b: new addresses join the org as Members with a role in this workspace only. */
  inviteToWorkspace(
    workspaceId: string,
    data: { emails: string[]; role: WorkspaceRole },
  ): Promise<{ data: PlaceInviteReply[] }> {
    return request(apiPath`/workspaces/${workspaceId}/invitations`, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** 21a: someone already in the org gets the whole project, or one role in some workspaces. */
  addToProject(
    projectId: string,
    data: { userId: string; access: ProjectAccessChoice },
  ): Promise<{
    userId: string
    scope: ProjectAccessChoice['scope']
    role: string
    /** The workspaces written (the workspaces scope): those asked for, less any already held. */
    workspaces?: { id: string; name: string }[]
  }> {
    return request(apiPath`/projects/${projectId}/members`, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** 21a: new addresses join the org as Members with this project's access only. */
  inviteToProject(
    projectId: string,
    data: { emails: string[]; access: ProjectAccessChoice },
  ): Promise<{ data: PlaceInviteReply[] }> {
    return request(apiPath`/projects/${projectId}/invitations`, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  setWorkspaceRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<unknown> {
    return request(apiPath`/workspaces/${workspaceId}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    })
  },

  removeWorkspaceMember(workspaceId: string, userId: string): Promise<{ ok: true }> {
    return request(apiPath`/workspaces/${workspaceId}/members/${userId}`, { method: 'DELETE' })
  },

  // Invitations (session only)
  listInvitations(org: string, cursor?: string): Promise<ListPage<InvitationItem>> {
    return request('/org-page/invitations' + query({ org, cursor }))
  },

  sendInvites(
    org: string,
    data: {
      emails: string[]
      role: 'member' | 'admin'
      places: { projectId: string; workspaceId: string | null; role: ProjectRole | WorkspaceRole }[]
    },
  ): Promise<{ data: { id: string; email: string }[] }> {
    return request(apiPath`/invitations` + query({ org }), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  resendInvite(org: string, id: string): Promise<{ ok: true; expiresAt: string }> {
    return request(apiPath`/invitations/${id}/resend` + query({ org }), { method: 'POST' })
  },

  cancelInvite(org: string, id: string): Promise<{ ok: true }> {
    return request(apiPath`/invitations/${id}` + query({ org }), { method: 'DELETE' })
  },

  // ── Notification channels: an organization's, or another home's of the same shape ──────────

  listNotificationChannels(home: ChannelHome): Promise<ChannelList> {
    return request(home.reads + '/notification-channels' + home.query)
  },

  /** The kinds of channel that can be added on this server, and whether email goes to members alone. */
  getChannelOptions(home: ChannelHome): Promise<{ kinds: ChannelKind[]; membersOnly: boolean }> {
    return request(home.reads + '/notification-channels/options' + home.query)
  },

  getNotificationChannel(home: ChannelHome, id: string): Promise<ChannelDetails> {
    return request(home.reads + apiPath`/notification-channels/${id}` + home.query)
  },

  listChannelMessages(home: ChannelHome, id: string): Promise<{ data: ChannelMessageRow[] }> {
    return request(home.reads + apiPath`/notification-channels/${id}/messages` + home.query)
  },

  getChannelRemoval(home: ChannelHome, id: string): Promise<ChannelRemoval> {
    return request(home.reads + apiPath`/notification-channels/${id}/removal` + home.query)
  },

  /** A webhook's signing secret comes back once. */
  createNotificationChannel(
    home: ChannelHome,
    data: { kind: ChannelKind; name: string; fields: ChannelFields; failures: boolean },
  ): Promise<{ id: string; signingSecret?: string }> {
    return request(home.writes + '/notification-channels' + home.query, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /**
   * `revision` is the channel's when it was opened, with a new name or fields. Comes back with a signing
   * secret when the saved details could not be read, and the old one was lost with them.
   */
  updateNotificationChannel(
    home: ChannelHome,
    id: string,
    data: { name?: string; enabled?: boolean; fields?: ChannelFields; revision?: number },
  ): Promise<{ signingSecret: string } | undefined> {
    return request(home.writes + apiPath`/notification-channels/${id}` + home.query, {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
  },

  deleteNotificationChannel(home: ChannelHome, id: string): Promise<void> {
    return request(home.writes + apiPath`/notification-channels/${id}` + home.query, {
      method: 'DELETE',
    })
  },

  /** Sends one message through what is typed; `error` says why it did not arrive. */
  testNewChannel(
    home: ChannelHome,
    data: { kind: ChannelKind; fields: ChannelFields },
  ): Promise<{ error: string | null }> {
    return request(home.writes + '/notification-channels/test' + home.query, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** The same through a saved channel, with `fields` typed over it when given. */
  testChannel(
    home: ChannelHome,
    id: string,
    data: { fields?: ChannelFields },
  ): Promise<{ error: string | null }> {
    return request(home.writes + apiPath`/notification-channels/${id}/test` + home.query, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** A new signing secret, shown once; the old one stops at once. */
  newChannelSecret(home: ChannelHome, id: string): Promise<{ signingSecret: string }> {
    return request(home.writes + apiPath`/notification-channels/${id}/secret` + home.query, {
      method: 'POST',
    })
  },

  listAlertRules(home: ChannelHome): Promise<{ data: AlertRule[] }> {
    return request(home.reads + '/notification-rules' + home.query)
  },

  getAlertRule(home: ChannelHome, kind: AlertKind): Promise<AlertRuleOptions> {
    return request(home.reads + apiPath`/notification-rules/${kind}` + home.query)
  },

  /**
   * Channel ids per step. With none the alert goes where the instance sends it,
   * or nowhere when `off`. `version` is the alert's when it was opened.
   */
  saveAlertRule(home: ChannelHome, kind: AlertKind, rule: AlertRuleChange): Promise<void> {
    return request(home.writes + apiPath`/notification-rules/${kind}` + home.query, {
      method: 'PUT',
      body: JSON.stringify(rule),
    })
  },

  listOrgKeys(org: string, cursor?: string): Promise<KeyTablePage> {
    return request('/org-page/keys' + query({ org, cursor }))
  },

  /** The project's own keys, or the multi-project keys reaching it. */
  listProjectKeys(
    org: string,
    projectId: string,
    table: 'own' | 'reaching',
    cursor?: string,
  ): Promise<KeyTablePage> {
    return request(apiPath`/projects/${projectId}/page/keys/${table}` + query({ org, cursor }))
  },

  countKeysByWorkspace(org: string, projectId: string): Promise<{ data: ApiWorkspaceKeyCount[] }> {
    return request(apiPath`/projects/${projectId}/page/keys/workspaces` + query({ org }))
  },

  /** The workspace's own keys, the multi-workspace keys reaching it, or the project's. */
  listWorkspaceKeys(
    workspaceId: string,
    table: 'own' | 'shared' | 'project',
    cursor?: string,
  ): Promise<KeyTablePage> {
    return request(apiPath`/workspaces/${workspaceId}/page/keys/${table}` + query({ cursor }))
  },

  /** The secret comes back once, as `key`. A project/workspace key may carry a scope set. */
  createKey(
    slugs: KeySlugs,
    data: {
      name: string
      level: KeyLevel
      permissions: KeyPermissions
      expiresAt: string | null
      projectIds?: string[]
      workspaceIds?: string[]
    },
  ): Promise<ApiCreatedKey> {
    return request(apiPath`/api-keys` + query(slugs), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** `seen` is the key as it was shown: one changed by someone else since is refused. */
  editKey(
    slugs: KeySlugs,
    id: string,
    data: {
      permissions?: KeyPermissions
      expiresAt?: string | null
      seen: { permissions: KeyPermissions; expiresAt: string | null }
    },
  ): Promise<unknown> {
    return request(apiPath`/api-keys/${id}` + query(slugs), {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
  },

  /** The new secret comes back once, as `key`; the old one stops working. */
  regenerateKey(
    slugs: KeySlugs,
    id: string,
    data: { expiresAt?: string | null; seen: string },
  ): Promise<ApiCreatedKey> {
    return request(apiPath`/api-keys/${id}/regenerate` + query(slugs), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** The whole-key kill-switch, from the key's home level. */
  revokeKey(slugs: KeySlugs, id: string): Promise<unknown> {
    return request(apiPath`/api-keys/${id}` + query(slugs), { method: 'DELETE' })
  },

  /** Per-consumer revoke: the addressed project or workspace drops its own slice of a shared key. */
  revokeKeyScope(slugs: KeySlugs, id: string): Promise<unknown> {
    return request(apiPath`/api-keys/${id}/scope` + query(slugs), { method: 'DELETE' })
  },

  // Variables (B4), addressed at their level like keys: `?org=` the
  // organization's own, `&project=` a project's own, `&workspace=` a
  // workspace's own; the resolved reads give a project's or a workspace's view.
  listOrgVariables(org: string, cursor?: string): Promise<ApiOrgVariablePage> {
    return request(apiPath`/env-vars` + query({ org, cursor }))
  },

  listResolvedProjectVariables(
    slugs: ProjectSlugs,
  ): Promise<{ data: ApiResolvedProjectVariable[] }> {
    return request(apiPath`/env-vars/resolved` + query(slugs))
  },

  listResolvedWorkspaceVariables(
    slugs: WorkspaceSlugs,
  ): Promise<{ data: ApiResolvedWorkspaceVariable[] }> {
    return request(apiPath`/env-vars/resolved` + query(slugs))
  },

  createVariable(
    slugs: KeySlugs,
    data: { name: string; value: string; isSecret: boolean; reach?: ApiVariableReachInput },
  ): Promise<ApiVariableRow & { skipped: string[] }> {
    return request(apiPath`/env-vars` + query(slugs), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** `value` left out keeps a secret's stored value. */
  updateVariable(
    slugs: KeySlugs,
    id: string,
    data: { value?: string; isSecret: boolean; reach?: ApiVariableReachInput },
  ): Promise<ApiVariableRow & { skipped: string[] }> {
    return request(apiPath`/env-vars/${id}` + query(slugs), {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
  },

  deleteVariable(slugs: KeySlugs, id: string): Promise<{ ok: true }> {
    return request(apiPath`/env-vars/${id}` + query(slugs), { method: 'DELETE' })
  },

  // Connections and the marketplace (B9): organization settings, `?org=`.
  /** Whether this deployment can offer the OAuth connect flow (and whether it is the dev stub). */
  getOAuthStatus(): Promise<{ enabled: boolean }> {
    return request(apiPath`/oauth/cloudflare/status`)
  },

  /** Records a pending authorization; the browser is then sent to the `url`. */
  startCloudflareOAuth(body: OAuthStartBody): Promise<{ url: string }> {
    return request(apiPath`/oauth/cloudflare/start`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /** `project` (a slug) narrows the list to the accounts that deploy that project. */
  listConnections(
    org: string,
    cursor?: string,
    project?: string,
  ): Promise<PaginatedResponse<ConnectionSummary>> {
    return request(apiPath`/connections` + query({ org, cursor, project }))
  },

  /** The organization's own accounts with only what an accounts page shows. */
  listConnectionAccounts(
    org: string,
    cursor?: string,
  ): Promise<PaginatedResponse<ConnectionAccount>> {
    return request(apiPath`/connections/accounts` + query({ org, cursor }))
  },

  /** Checks the token with Cloudflare first: a refusal is a `400` on `token` or `accountId`. */
  createConnection(
    org: string,
    data: { name: string; accountId: string; apiToken: string } & ApiConnectionProjects,
  ): Promise<ConnectionSummary> {
    const { accountId, apiToken, ...rest } = data
    return request(apiPath`/connections` + query({ org }), {
      method: 'POST',
      body: JSON.stringify({
        provider: 'cloudflare',
        credentials: { accountId, apiToken },
        ...rest,
      }),
    })
  },

  /** `apiToken` replaces the token and keeps the account, checked as on create. */
  updateConnection(
    org: string,
    id: string,
    data: { name?: string; apiToken?: string; accountId?: string } & ApiConnectionProjects,
  ): Promise<ConnectionSummary> {
    const { apiToken, accountId, ...rest } = data
    return request(apiPath`/connections/${id}` + query({ org }), {
      method: 'PATCH',
      body: JSON.stringify({
        ...rest,
        ...(apiToken !== undefined && {
          credentials: { apiToken, ...(accountId && { accountId }) },
        }),
      }),
    })
  },

  /** `leaveRunning`: delete it with workflows still deployed, recording them as down and leaving their Workers. */
  deleteConnection(org: string, id: string, leaveRunning = false): Promise<{ ok: true }> {
    return request(
      apiPath`/connections/${id}` + query({ org, ...(leaveRunning && { leaveRunning: 'true' }) }),
      { method: 'DELETE' },
    )
  },

  /** Resources › Nodes' filter bar: Show counts, categories, a chosen registry. */
  getMarketplaceFilters(org: string): Promise<MarketplaceFilters> {
    return request(apiPath`/org-page/marketplace/filters` + query({ org }))
  },

  /** One card section of Resources › Nodes, filtered on the server, a page at a time. */
  listMarketplaceNodes(
    org: string,
    section: 'installed' | 'available',
    filter: { category?: string; q?: string },
    cursor?: string,
  ): Promise<ListPage<MarketplaceCard>> {
    return request(
      apiPath`/org-page/marketplace/nodes` +
        query({ org, section, category: filter.category, q: filter.q, cursor }),
    )
  },

  changeNode(
    org: string,
    change: 'install' | 'uninstall' | 'update',
    nodeId: string,
  ): Promise<unknown> {
    return request(apiPath`/marketplace/${change}` + query({ org }), {
      method: 'POST',
      body: JSON.stringify({ nodeId }),
    })
  },

  /** Org → Connections: its cards, a page at a time. */
  listOrgAccountCards(org: string, cursor?: string): Promise<ListPage<OrgAccountCard>> {
    return request(apiPath`/org-page/accounts` + query({ org, cursor }))
  },

  // A project's accounts (23a–23c), by the project's id: one read per section and dialog.
  listProjectAccounts(projectId: string, cursor?: string): Promise<ProjectAccountsPage> {
    return request(apiPath`/projects/${projectId}/page/accounts` + query({ cursor }))
  },

  listWorkspaceAccounts(
    projectId: string,
    cursor?: string,
  ): Promise<ListPage<ProjectWorkspaceConnection>> {
    return request(apiPath`/projects/${projectId}/page/workspace-accounts` + query({ cursor }))
  },

  listAccountOptions(projectId: string): Promise<{ data: AccountOption[] }> {
    return request(apiPath`/projects/${projectId}/page/account-options`)
  },

  listDefaultAccountOptions(projectId: string): Promise<{ data: DefaultAccountOption[] }> {
    return request(apiPath`/projects/${projectId}/page/default-account-options`)
  },

  listAddableAccounts(projectId: string): Promise<{ data: AddableAccount[] }> {
    return request(apiPath`/projects/${projectId}/page/addable-accounts`)
  },

  /** Removing an account: the workspaces set to it, and the workflows live on it. */
  getAccountRemoval(projectId: string, connectionId: string): Promise<AccountRemoval> {
    return request(apiPath`/projects/${projectId}/page/accounts/${connectionId}/removal`)
  },

  getDefaultAccount(projectId: string): Promise<DefaultAccount> {
    return request(apiPath`/projects/${projectId}/page/default-account`)
  },

  getWorkspaceAccount(workspaceId: string): Promise<WorkspaceAccount> {
    return request(apiPath`/workspaces/${workspaceId}/page/account`)
  },

  addProjectConnections(
    org: string,
    projectId: string,
    connectionIds: string[],
  ): Promise<{ added: { id: string; name: string }[]; defaultId: string | null }> {
    return request(apiPath`/projects/${projectId}/connections` + query({ org }), {
      method: 'POST',
      body: JSON.stringify({ connectionIds }),
    })
  },

  /** Checks the token with Cloudflare first: a refusal is a `400` on `token` or `accountId`. */
  createProjectConnection(
    org: string,
    projectId: string,
    data: { name: string; accountId: string; token: string; makeDefault: boolean },
  ): Promise<{ id: string; name: string; scope: 'shared' | 'project'; isDefault: boolean }> {
    return request(apiPath`/projects/${projectId}/connections/new` + query({ org }), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** Renames an account the project owns. */
  renameProjectConnection(
    org: string,
    projectId: string,
    connectionId: string,
    name: string,
  ): Promise<unknown> {
    return request(apiPath`/projects/${projectId}/connections/${connectionId}` + query({ org }), {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    })
  },

  replaceProjectConnectionToken(
    org: string,
    projectId: string,
    connectionId: string,
    token: string,
    accountId?: string,
  ): Promise<unknown> {
    return request(apiPath`/projects/${projectId}/connections/${connectionId}` + query({ org }), {
      method: 'PATCH',
      body: JSON.stringify({ token, ...(accountId && { accountId }) }),
    })
  },

  removeProjectConnection(org: string, projectId: string, connectionId: string): Promise<unknown> {
    return request(apiPath`/projects/${projectId}/connections/${connectionId}` + query({ org }), {
      method: 'DELETE',
    })
  },

  setProjectDefaultConnection(
    org: string,
    projectId: string,
    connectionId: string,
  ): Promise<unknown> {
    return request(apiPath`/projects/${projectId}/default-connection` + query({ org }), {
      method: 'PUT',
      body: JSON.stringify({ connectionId }),
    })
  },

  setWorkspaceConnection(
    org: string,
    projectId: string,
    workspaceId: string,
    connectionId: string | null,
  ): Promise<unknown> {
    return request(
      apiPath`/projects/${projectId}/workspaces/${workspaceId}/connection` + query({ org }),
      {
        method: 'PUT',
        body: JSON.stringify({ connectionId }),
      },
    )
  },

  // A project's and a workspace's own pages, one request per section (session only)

  getProjectGeneral(projectId: string): Promise<ProjectGeneral> {
    return request(apiPath`/projects/${projectId}/page/general`)
  },

  /** Where the project is now, whatever address the page knew. */
  getProjectAddress(projectId: string): Promise<ProjectAddress> {
    return request(apiPath`/projects/${projectId}/page/address`)
  },

  getProjectRemoval(projectId: string): Promise<ProjectRemoval> {
    return request(apiPath`/projects/${projectId}/page/general/removal`)
  },

  getProjectWelcome(projectId: string): Promise<ProjectWelcome> {
    return request(apiPath`/projects/${projectId}/page/welcome`)
  },

  getNewWorkspace(projectId: string): Promise<NewWorkspaceInherits> {
    return request(apiPath`/projects/${projectId}/page/new-workspace`)
  },

  getWorkspaceGeneral(workspaceId: string): Promise<WorkspaceGeneral> {
    return request(apiPath`/workspaces/${workspaceId}/page/general`)
  },

  getWorkspaceWelcome(workspaceId: string): Promise<WorkspaceWelcome> {
    return request(apiPath`/workspaces/${workspaceId}/page/welcome`)
  },

  listWorkspaceItems(
    workspaceId: string,
    filter: { kind: 'workflow' | 'script'; filter: string; cursor?: string },
  ): Promise<WorkspaceItemList> {
    return request(apiPath`/workspaces/${workspaceId}/page/items` + query(filter))
  },

  getMoveTargets(workspaceId: string): Promise<MoveTargets> {
    return request(apiPath`/workspaces/${workspaceId}/page/move`)
  },

  listMoveItems(workspaceId: string, page: { cursor?: string }): Promise<MoveItemList> {
    return request(apiPath`/workspaces/${workspaceId}/page/move/items` + query(page))
  },

  // The switchers, pickers and dialogs, one request per control (session only)

  listSwitcherOrgs(): Promise<{ data: SwitcherOrg[] }> {
    return request('/orgs/switcher')
  },

  listSwitcherProjects(org: string): Promise<{ data: SwitcherProject[] }> {
    return request('/org-page/project-switcher' + query({ org }))
  },

  listHomeProjects(
    org: string,
    params: { search: string; recent: string[]; cursor?: string },
  ): Promise<{ data: HomeProject[]; nextCursor: string | null }> {
    return request(
      '/org-page/home-projects' +
        query({
          org,
          search: params.search || undefined,
          recent: params.recent.join(',') || undefined,
          cursor: params.cursor,
        }),
    )
  },

  listProjectOptions(org: string): Promise<{ data: PlaceOption[] }> {
    return request('/org-page/project-options' + query({ org }))
  },

  listBuildPlaces(org: string): Promise<{ data: BuildPlace[] }> {
    return request('/org-page/build-places' + query({ org }))
  },

  listInvitePlaces(org: string): Promise<{ data: InvitePlace[] }> {
    return request('/org-page/invite-places' + query({ org }))
  },

  getLandingProject(org: string, recent: string[]): Promise<{ slug: string | null }> {
    return request('/org-page/landing-project' + query({ org, recent: recent.join(',') }))
  },

  getProjectSlug(org: string, name: string): Promise<{ slug: string }> {
    return request('/org-page/project-slug' + query({ org, name }))
  },

  listPeopleOptions(org: string): Promise<{ data: PersonOption[] }> {
    return request('/org-page/people-options' + query({ org }))
  },

  listOrgAdmins(org: string): Promise<{ data: OrgAdminOption[] }> {
    return request('/org-page/admins' + query({ org }))
  },

  listWorkspaceCards(projectId: string): Promise<{ data: WorkspaceCardData[] }> {
    return request(apiPath`/projects/${projectId}/page/workspaces`)
  },

  listSwitcherWorkspaces(projectId: string): Promise<{ data: SwitcherWorkspace[] }> {
    return request(apiPath`/projects/${projectId}/page/workspace-switcher`)
  },

  listMenuWorkspaces(projectId: string): Promise<{ data: MenuWorkspace[] }> {
    return request(apiPath`/projects/${projectId}/page/menu`)
  },

  listWorkspaceOptions(projectId: string): Promise<{ data: PlaceOption[] }> {
    return request(apiPath`/projects/${projectId}/page/workspace-options`)
  },

  getWorkspaceSlug(projectId: string, name: string): Promise<{ slug: string | null }> {
    return request(apiPath`/projects/${projectId}/page/workspace-slug` + query({ name }))
  },

  listNewWorkspacePeople(projectId: string): Promise<{ data: PersonOption[] }> {
    return request(apiPath`/projects/${projectId}/page/new-workspace/people`)
  },

  listProjectCandidates(projectId: string): Promise<{ data: ProjectCandidate[] }> {
    return request(apiPath`/projects/${projectId}/page/add-people`)
  },

  listMoveOrgs(projectId: string): Promise<{ data: MoveOrgOption[] }> {
    return request(apiPath`/projects/${projectId}/page/move-orgs`)
  },

  listWorkspaceCandidates(workspaceId: string): Promise<{ data: WorkspaceCandidate[] }> {
    return request(apiPath`/workspaces/${workspaceId}/page/add-people`)
  },

  getInvite(token: string): Promise<ApiInviteView> {
    return request(apiPath`/invitations/${token}`)
  },

  acceptInvite(token: string): Promise<{ org: string; project?: string; workspace?: string }> {
    return request(apiPath`/invitations/${token}/accept`, { method: 'POST' })
  },

  answerInvite(
    token: string,
    action: 'decline' | 'undo-decline' | 'ask-again',
  ): Promise<{ ok: true }> {
    return request(apiPath`/invitations/${token}/${action}`, { method: 'POST' })
  },

  listMyInvites(): Promise<{ data: ApiPendingInvite[] }> {
    return request('/me/invitations')
  },

  // A Viewer's edit-access request (session only)
  getEditRequest(workspaceId: string): Promise<ApiAccessRequest | null> {
    return request(apiPath`/workspaces/${workspaceId}/access-request`)
  },

  requestEditAccess(workspaceId: string): Promise<ApiAccessRequest> {
    return request(apiPath`/workspaces/${workspaceId}/access-requests`, { method: 'POST' })
  },

  updateWorkspace(
    id: string,
    data: { name?: string; slug?: string; description?: string | null; colour?: WorkspaceColour },
  ): Promise<ApiWorkspaceRow> {
    return request(apiPath`/workspaces/${id}`, { method: 'PATCH', body: JSON.stringify(data) })
  },

  deleteWorkspace(id: string): Promise<{ ok: true }> {
    return request(apiPath`/workspaces/${id}`, { method: 'DELETE' })
  },

  setWorkspaceLock(id: string, locked: boolean): Promise<{ lock: ApiLock | null }> {
    return request(apiPath`/workspaces/${id}/lock`, {
      method: 'PUT',
      body: JSON.stringify({ locked }),
    })
  },

  moveWorkflows(
    id: string,
    data: { workflowIds: string[]; targetWorkspaceId: string },
  ): Promise<{ moved: string[] }> {
    return request(apiPath`/workspaces/${id}/move-workflows`, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  setWorkflowShared(
    slugs: WorkspaceSlugs,
    id: string,
    shared: boolean,
  ): Promise<{ sharing: ApiSharing | null; brokenCallers?: ItemCallers }> {
    return request(apiPath`/workflows/${id}/share` + query(slugs), {
      method: 'PUT',
      body: JSON.stringify({ shared }),
    })
  },

  /** `GET /workflows/:id/page/name-switch`: whether to offer lowercase names in code. */
  getNameSwitchOffer(slugs: WorkspaceSlugs, id: string): Promise<NameSwitchOffer> {
    return request(apiPath`/workflows/${id}/page/name-switch` + query(slugs))
  },

  /** `GET /workflows/:id/page/name-switch/changes`: what the switch would change. */
  getNameSwitchChanges(slugs: WorkspaceSlugs, id: string): Promise<NameSwitchChanges> {
    return request(apiPath`/workflows/${id}/page/name-switch/changes` + query(slugs))
  },

  /** `POST /workflows/:id/page/name-switch/keep`: the older names stay, and the offer ends. */
  keepOlderNames(slugs: WorkspaceSlugs, id: string): Promise<void> {
    return request(apiPath`/workflows/${id}/page/name-switch/keep` + query(slugs), {
      method: 'POST',
    })
  },

  /** `POST /workflows/:id/page/name-switch`: saves the workflow with lowercase names. */
  switchNames(slugs: WorkspaceSlugs, id: string, graphHash: string): Promise<NameSwitchDone> {
    return request(apiPath`/workflows/${id}/page/name-switch` + query(slugs), {
      method: 'POST',
      body: JSON.stringify({ graphHash }),
    })
  },

  /** `GET /workflows/:id/page/unshare-impact`: who in other workspaces calls it. */
  getUnshareImpact(slugs: WorkspaceSlugs, id: string): Promise<ItemUnshareImpact> {
    return request(apiPath`/workflows/${id}/page/unshare-impact` + query(slugs))
  },

  listProjectShared(
    org: string,
    projectId: string,
    filter: { cursor?: string; limit?: number } = {},
  ): Promise<PaginatedResponse<ApiSharedItem>> {
    return request(apiPath`/projects/${projectId}/shared` + query({ org, ...filter }))
  },

  /** `GET /audit-events`: one page of the organization's log, newest first (B7). */
  listAuditEvents(org: string, filter: AuditFilter = {}): Promise<AuditPage> {
    return request(apiPath`/audit-events` + query({ org, ...filter }))
  },

  /** `GET /notifications`: the person's Inbox in the org, newest first, with its counts (B8). */
  listNotifications(org: string): Promise<InboxPage> {
    return request(apiPath`/notifications` + query({ org }))
  },

  /** The rail's two markers in one read; what is behind them is fetched when it opens. */
  getRailMarkers(org: string): Promise<RailMarkers> {
    return request(apiPath`/rail` + query({ org }))
  },

  markNotificationRead(org: string, id: string): Promise<{ ok: true }> {
    return request(apiPath`/notifications/${id}/read` + query({ org }), {
      method: 'POST',
    })
  },

  markAllNotificationsRead(org: string): Promise<{ updated: number }> {
    return request(apiPath`/notifications/read-all` + query({ org }), { method: 'POST' })
  },

  /** Approve or decline an edit-access request, by the request's id (B2). */
  decideAccessRequest(
    id: string,
    decision: 'approve' | 'decline',
  ): Promise<{ ok: true; alreadyEditing: boolean }> {
    return request(apiPath`/access-requests/${id}/${decision}`, { method: 'POST' })
  },

  /** What's new's notes, "New to you" marked (B8): fetched when it opens. */
  listReleases(): Promise<ReleaseList> {
    return request('/releases')
  },

  /** Closing What's new: the ids of the notes it showed. */
  recordReleaseVisit(seen: string[]): Promise<Pick<RailMarkers, 'whatsNew'>> {
    return request('/releases/visit', { method: 'PUT', body: JSON.stringify({ seen }) })
  },

  listSharedWith(
    workspaceId: string,
    page: { cursor?: string; limit?: number },
  ): Promise<PaginatedResponse<SharedWithItem>> {
    return request(apiPath`/workspaces/${workspaceId}/page/shared` + query(page))
  },

  /** Answers with the row as stored: none of the status fields a listing carries. */
  createWorkflow(
    slugs: WorkspaceSlugs,
    data: { name: string; description?: string; kind?: 'workflow' | 'script' },
  ): Promise<WorkflowSummary & { workspaceId: string }> {
    return request(apiPath`/workflows` + query(slugs), {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** Saves `ir` as the workflow's next version, in the project the slugs name (import). */
  createVersion(slugs: ProjectSlugs, workflowId: string, ir: unknown): Promise<{ id: string }> {
    const { org, project } = slugs
    return request(apiPath`/workflows/${workflowId}/versions` + query({ org, project }), {
      method: 'POST',
      body: JSON.stringify({ ir }),
    })
  },

  deleteWorkflow(slugs: ProjectSlugs, workflowId: string): Promise<{ ok: true }> {
    const { org, project } = slugs
    return request(apiPath`/workflows/${workflowId}` + query({ org, project }), {
      method: 'DELETE',
    })
  },

  listRuns(slugs: WorkspaceSlugs, filter: ApiRunFilter): Promise<ApiRunPage> {
    return request(apiPath`/runs` + query({ ...slugs, ...filter }))
  },

  /** Your account › Profile: the person, their orgs and why Delete is off. */
  getAccountProfile(): Promise<AccountProfile> {
    return request('/account/page/profile')
  },

  /** Your account › Sign-in methods: the ways in and which are linked. */
  getAccountSignIn(): Promise<AccountSignIn> {
    return request('/account/page/sign-in')
  },

  /** The authenticator app and passkeys: Your account's section and the welcome step. */
  getSecondStep(): Promise<SecondStep> {
    return request('/account/page/second-step')
  },

  /** The first-run screens (/welcome) are done; a repeat answers the first time's stamp. */
  completeOnboarding(): Promise<{ onboardedAt: string }> {
    return request('/account/onboarding/complete', { method: 'POST' })
  },

  /**
   * Ends the first-run screens with the person's name, their organization and
   * a project in it. A repeat makes nothing and answers where the first led.
   */
  startOrganization(names: { name: string; organizationName: string }): Promise<{
    place: { organization: string; project: string | null; projectId?: string | null } | null
  }> {
    return request('/account/onboarding/organization', {
      method: 'POST',
      body: JSON.stringify(names),
    })
  },

  /**
   * "Confirm it's you" with a 6-digit code or a recovery code; the first right
   * code also turns a new authenticator app on.
   */
  confirmWithCode(code: string): Promise<{ ok: true }> {
    return request('/account/confirm', { method: 'POST', body: JSON.stringify({ code }) })
  },

  /** Their project and workspace roles there go too; the only owner gets a `409`. */
  leaveOrg(orgId: string): Promise<{ ok: true }> {
    return request(apiPath`/account/orgs/${orgId}/leave`, { method: 'POST' })
  },
  /** The photo as the request body (B10); answers its `/api/images/…` path. */
  uploadPhoto(image: Blob): Promise<{ image: string }> {
    return request('/account/photo', {
      method: 'PUT',
      body: image,
      headers: { 'Content-Type': image.type },
    })
  },
  removePhoto(): Promise<{ image: null }> {
    return request('/account/photo', { method: 'DELETE' })
  },
  /** The org's logo as the request body; owners and admins only. */
  uploadOrgLogo(orgId: string, logo: Blob): Promise<{ logo: string }> {
    return request(apiPath`/orgs/${orgId}/logo`, {
      method: 'PUT',
      body: logo,
      headers: { 'Content-Type': logo.type },
    })
  },
  removeOrgLogo(orgId: string): Promise<{ logo: null }> {
    return request(apiPath`/orgs/${orgId}/logo`, { method: 'DELETE' })
  },

  listAccountSessions(): Promise<{ data: AccountSession[] }> {
    return request('/account/sessions')
  },

  revokeAccountSession(sessionId: string): Promise<{ ok: true }> {
    return request(apiPath`/account/sessions/${sessionId}`, { method: 'DELETE' })
  },

  revokeOtherAccountSessions(): Promise<{ count: number }> {
    return request('/account/sessions?scope=others', { method: 'DELETE' })
  },

  listConnectedApps(): Promise<{ data: ConnectedApp[] }> {
    return request('/account/page/connected-apps')
  },

  /** One of the person's own agent apps, or every one when no id is given. */
  disconnectApps(id?: string): Promise<{ count: number }> {
    const path = id ? apiPath`/account/connected-apps/${id}` : '/account/connected-apps'
    return request(path, { method: 'DELETE' })
  },

  exportAccount(): Promise<AccountExport> {
    return request('/account/export', { method: 'POST' })
  },
}
