import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { AuditFilter } from '../../types/dashboard/audit'
import type { ItemFilter, ItemKind } from '../../types/dashboard/items'
import type { RunFilter } from '../../types/dashboard/runs'
import type { ScopeSlugs } from '../../types/dashboard/scope'

type WorkspaceSlugs = Required<ScopeSlugs>

// One key tree for the dashboard. Each key starts with its domain so a
// mutation can invalidate a whole domain by prefix. Keys that read through a
// project or workspace are shaped [dash, domain, org, project, workspace | null, …]
// so `readsGoneSlugs` can find them after a delete or a URL change.
export const dashKeys = {
  /**
   * Every query of `domain` that reads through the project: the project's own
   * (workspace slot null) and each workspace's. Mutations invalidate this, so a
   * workspace-level list is never missed.
   */
  inProject: (domain: ScopedDomain, org: string, project: string) =>
    ['dash', domain, org, project] as const,
  viewer: () => ['dash', 'viewer'] as const,
  account: () => ['dash', 'account'] as const,
  signInMethods: () => ['dash', 'signInMethods'] as const,
  secondStep: () => ['dash', 'secondStep'] as const,
  sessions: () => ['dash', 'sessions'] as const,
  connectedApps: () => ['dash', 'connectedApps'] as const,
  orgs: () => ['dash', 'orgs'] as const,
  /** Under `orgs`, so a change to any organization refreshes it. */
  switcherOrgs: () => ['dash', 'orgs', 'switcher'] as const,
  moveOrgs: (org: string, project: string) => ['dash', 'orgs', 'move', org, project] as const,
  projects: (org: string) => ['dash', 'projects', org] as const,
  /** The org's project pickers, all under `projects`. */
  homeProjects: (org: string, search: string, recent: string[]) =>
    ['dash', 'projects', org, 'home', search, recent] as const,
  switcherProjects: (org: string) => ['dash', 'projects', org, 'switcher'] as const,
  buildPlaces: (org: string) => ['dash', 'projects', org, 'build-places'] as const,
  projectOptions: (org: string) => ['dash', 'projects', org, 'options'] as const,
  invitePlaces: (org: string) => ['dash', 'projects', org, 'invite-places'] as const,
  landingProject: (org: string, recent: string[]) =>
    ['dash', 'projects', org, 'landing', recent] as const,
  projectSlug: (org: string, name: string) => ['dash', 'projects', org, 'slug', name] as const,
  /** The org home's Failing now tile and Recent activity: one request. */
  homeSummary: (org: string) => ['dash', 'home-summary', org] as const,
  scope: () => ['dash', 'scope'] as const,
  scopeOf: (slugs: ScopeSlugs) =>
    ['dash', 'scope', slugs.org, slugs.project ?? null, slugs.workspace ?? null] as const,
  workspaces: (org: string, project: string) => ['dash', 'workspaces', org, project, null] as const,
  /** The project's workspace pickers, all under `workspaces`. */
  workspaceCards: (org: string, project: string) =>
    ['dash', 'workspaces', org, project, null, 'cards'] as const,
  switcherWorkspaces: (org: string, project: string) =>
    ['dash', 'workspaces', org, project, null, 'switcher'] as const,
  menuWorkspaces: (org: string, project: string) =>
    ['dash', 'workspaces', org, project, null, 'menu'] as const,
  workspaceOptions: (org: string, project: string) =>
    ['dash', 'workspaces', org, project, null, 'options'] as const,
  workspaceSlug: (org: string, project: string, name: string) =>
    ['dash', 'workspaces', org, project, null, 'slug', name] as const,
  /** Workspace settings → Members, all under `workspaces`. */
  workspacePeople: (s: WorkspaceSlugs, part: 'own' | 'inherited' | 'leaving') =>
    ['dash', 'workspaces', s.org, s.project, s.workspace, 'people', part] as const,
  items: (org: string, project: string) => ['dash', 'items', org, project] as const,
  itemsOf: (s: WorkspaceSlugs, kind: ItemKind, filter: ItemFilter) =>
    ['dash', 'items', s.org, s.project, s.workspace, kind, filter] as const,
  /** Under `items`, so a move or a share refreshes them. */
  moveTargets: (s: WorkspaceSlugs) =>
    ['dash', 'items', s.org, s.project, s.workspace, 'move-targets'] as const,
  moveItems: (s: WorkspaceSlugs) =>
    ['dash', 'items', s.org, s.project, s.workspace, 'move'] as const,
  shared: (org: string, project: string) => ['dash', 'shared', org, project] as const,
  sharedWith: (s: WorkspaceSlugs) => ['dash', 'shared', s.org, s.project, s.workspace] as const,
  /** Read as Unshare is pressed, never with the list: who in other workspaces calls it. */
  unshareImpact: (s: WorkspaceSlugs, workflowId: string) =>
    ['dash', 'shared', s.org, s.project, s.workspace, 'unshare-impact', workflowId] as const,
  /** Whether a workflow is offered lowercase names in code, and what that would change. */
  nameSwitch: (s: WorkspaceSlugs, workflowId: string, part: 'offer' | 'changes') =>
    ['dash', 'name-switch', s.org, s.project, s.workspace, workflowId, part] as const,
  projectShared: (org: string, project: string) => ['dash', 'shared', org, project, null] as const,
  runs: (org: string, project: string) => ['dash', 'runs', org, project] as const,
  runsOf: (s: WorkspaceSlugs, filter: RunFilter) =>
    ['dash', 'runs', s.org, s.project, s.workspace, filter] as const,
  /** A place's Library: a workspace's, or the project's own (workspace slot null). */
  library: (p: { org: string; project: string; workspace?: string }) =>
    ['dash', 'library', p.org, p.project, p.workspace ?? null] as const,
  libraryTree: (p: { org: string; project: string; workspace?: string }) =>
    ['dash', 'library', p.org, p.project, p.workspace ?? null, 'tree'] as const,
  editRequest: (s: WorkspaceSlugs) => ['dash', 'requests', s.org, s.project, s.workspace] as const,
  /** The project's and its workspaces' own page sections. */
  setup: (org: string, project: string) => ['dash', 'setup', org, project] as const,
  projectSummary: (org: string, project: string) =>
    ['dash', 'setup', org, project, null, 'summary'] as const,
  projectGeneral: (org: string, project: string) =>
    ['dash', 'setup', org, project, null, 'general'] as const,
  projectRemoval: (org: string, project: string) =>
    ['dash', 'setup', org, project, null, 'removal'] as const,
  projectWelcome: (org: string, project: string) =>
    ['dash', 'setup', org, project, null, 'welcome'] as const,
  newWorkspace: (org: string, project: string) =>
    ['dash', 'setup', org, project, null, 'new-workspace'] as const,
  workspaceGeneral: (s: WorkspaceSlugs) =>
    ['dash', 'setup', s.org, s.project, s.workspace, 'general'] as const,
  workspaceWelcome: (s: WorkspaceSlugs) =>
    ['dash', 'setup', s.org, s.project, s.workspace, 'welcome'] as const,
  /** Under `workspaces`, so whatever changes its people or its counts refreshes it. */
  workspaceOverview: (s: WorkspaceSlugs) =>
    ['dash', 'workspaces', s.org, s.project, s.workspace, 'overview'] as const,
  workspaceSettingsCounts: (s: WorkspaceSlugs) =>
    ['dash', 'settings-counts', s.org, s.project, s.workspace] as const,
  projectKeys: (org: string, project: string, table: 'own' | 'reaching') =>
    ['dash', 'keys', org, project, null, table] as const,
  projectWorkspaceKeys: (org: string, project: string) =>
    ['dash', 'keys', org, project, null, 'workspaces'] as const,
  projectVariables: (org: string, project: string) =>
    ['dash', 'variables', org, project, null] as const,
  projectMembers: (org: string, project: string, part: 'whole' | 'workspaces') =>
    ['dash', 'members', org, project, null, part] as const,
  newWorkspacePeople: (org: string, project: string) =>
    ['dash', 'members', org, project, null, 'new-workspace'] as const,
  projectCandidates: (org: string, project: string) =>
    ['dash', 'members', org, project, null, 'add-people'] as const,
  workspaceCandidates: (s: WorkspaceSlugs) =>
    ['dash', 'members', s.org, s.project, s.workspace, 'add-people'] as const,
  orgPeople: (org: string) => ['dash', 'members', org, null, null] as const,
  /** The access editor's reads sit under it: a saved grant refreshes both. */
  orgMembers: (org: string) => ['dash', 'orgMembers', org] as const,
  orgAdmins: (org: string) => ['dash', 'orgMembers', org, 'admins'] as const,
  personAccess: (org: string, userId: string, addToProject?: string) =>
    ['dash', 'orgMembers', org, userId, addToProject ?? null] as const,
  invitations: (org: string) => ['dash', 'invitations', org] as const,
  connections: (org: string) => ['dash', 'connections', org] as const,
  /** The org's own accounts (`/connections/accounts`); under `connections(org)`, never a project slug. */
  connectionAccounts: (org: string) => ['dash', 'connections', org, null, 'accounts'] as const,
  /** Under `connections(org)`, so a change to any connection refreshes it too. */
  /** Without `part`, every read of the project's accounts. */
  projectConnections: (org: string, project: string, part?: string) =>
    part === undefined
      ? (['dash', 'connections', org, project] as const)
      : (['dash', 'connections', org, project, part] as const),
  /** Org → Connections' cards. */
  orgAccountCards: (org: string) => ['dash', 'connections', org, null, 'cards'] as const,
  /** The Settings rows' account(s); under `connections(org)` too. */
  connectionSummary: (org: string, project: string, workspaceId?: string) =>
    ['dash', 'connections', org, project, 'summary', workspaceId ?? null] as const,
  orgKeys: (org: string) => ['dash', 'orgKeys', org] as const,
  /** Without `part`, every read of the org's marketplace. */
  orgNodes: (org: string, part?: string) =>
    part === undefined
      ? (['dash', 'orgNodes', org] as const)
      : (['dash', 'orgNodes', org, part] as const),
  resourceCounts: (org: string) => ['dash', 'resources', org, 'counts'] as const,
  /** Everything of the Assistant's, for one organization (or an extension's `ModelHome`). */
  assistant: (org: string) => ['dash', 'assistant', org] as const,
  assistantPart: (org: string, ...part: string[]) => ['dash', 'assistant', org, ...part] as const,
  notifications: (org: string) => ['dash', 'notifications', org] as const,
  /** Under `notifications(org)`, so a read mark refreshes the badge too. */
  rail: (org: string) => ['dash', 'notifications', org, 'rail'] as const,
  /**
   * Every query of a domain in every org: for changes made from outside an org,
   * like answering an invite to it.
   */
  inAnyOrg: (domain: string) => ['dash', domain] as const,
  invite: (token: string) => ['dash', 'invite', token] as const,
  myInvites: () => ['dash', 'myInvites'] as const,
  releases: () => ['dash', 'releases'] as const,
  audit: (org: string, filter: AuditFilter) => ['dash', 'audit', org, filter] as const,
  /** Org-level variables: the project and workspace slots are empty. */
  orgVariables: (org: string) => ['dash', 'variables', org, null, null] as const,
  /** Every query of a domain across the org's projects and workspaces. */
  inOrg: (domain: ScopedDomain, org: string) => ['dash', domain, org] as const,
  workspaceKeys: (s: WorkspaceSlugs, table: 'own' | 'shared' | 'project') =>
    ['dash', 'keys', s.org, s.project, s.workspace, table] as const,
  /** The organization's notification channels; each part of the page under its own. */
  notificationChannels: (org: string) => ['dash', 'notification-channels', org, 'list'] as const,
  notificationChannelOptions: (org: string) =>
    ['dash', 'notification-channels', org, 'options'] as const,
  notificationChannel: (org: string, id: string, part: 'details' | 'messages' | 'removal') =>
    ['dash', 'notification-channels', org, 'one', id, part] as const,
  notificationRules: (org: string) => ['dash', 'notification-channels', org, 'rules'] as const,
  notificationRule: (org: string, kind: string) =>
    ['dash', 'notification-channels', org, 'rules', kind] as const,
  workspaceVariables: (s: WorkspaceSlugs) =>
    ['dash', 'variables', s.org, s.project, s.workspace] as const,
}

const SCOPED = [
  'scope',
  'workspaces',
  'items',
  'shared',
  'runs',
  'library',
  'requests',
  'setup',
  'keys',
  'variables',
  'members',
  'settings-counts',
] as const

type ScopedDomain = (typeof SCOPED)[number]

const SCOPED_DOMAINS = new Set<string>(SCOPED)

// Org-level lists, keyed [dash, domain, org]: gone with the org's slug too.
const ORG_DOMAINS = new Set([
  'orgMembers',
  'invitations',
  'connections',
  'orgKeys',
  'projects',
  'orgNodes',
  'audit',
  'notifications',
  'notification-channels',
])

/** Any workspace's Overview (`dashKeys.workspaceOverview`), for a change that may reach every one. */
export function isWorkspaceOverviewKey(key: QueryKey): boolean {
  const [dash, domain, , , , section] = key
  return dash === 'dash' && domain === 'workspaces' && section === 'overview' && key.length === 6
}

/** Whether a key is an org's rail (`dashKeys.rail`). */
export function isRailKey(key: QueryKey): boolean {
  return key[0] === 'dash' && key[1] === 'notifications' && key[3] === 'rail'
}

/** Whether a scoped key reads through slugs that no longer exist. */
function readsGoneSlugs(key: QueryKey, gone: ScopeSlugs): boolean {
  const [, domain, org, project, workspace] = key
  if (org !== gone.org) return false
  if (ORG_DOMAINS.has(domain as string)) return gone.project === undefined
  if (!SCOPED_DOMAINS.has(domain as string)) return false
  if (gone.project !== undefined && project !== gone.project) return false
  // Project-level keys (workspace slot null) outlive a gone workspace and are refetched.
  if (gone.workspace !== undefined && workspace !== gone.workspace) return false
  return true
}

/**
 * Invalidates every query under `keys`. With `gone` (the slugs a delete or a
 * URL change just removed), queries that read through those slugs are only
 * marked stale, not refetched: the page still showing them is about to
 * navigate away, and a refetch would flash it to Not found first.
 */
export function invalidateAll(
  client: QueryClient,
  keys: QueryKey[],
  gone?: ScopeSlugs,
): Promise<void> {
  const reads = (key: QueryKey) => gone !== undefined && readsGoneSlugs(key, gone)
  return Promise.all(
    keys.flatMap((queryKey) => [
      client.invalidateQueries({ queryKey, predicate: (query) => !reads(query.queryKey) }),
      client.invalidateQueries({
        queryKey,
        predicate: (query) => reads(query.queryKey),
        refetchType: 'none',
      }),
    ]),
  ).then(() => undefined)
}
