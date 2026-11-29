import type { ScopeSlugs } from '../types/dashboard/scope'
import { isBrowser } from './utils'

// Every href in the new dashboard is built here, so the URL shape lives in one
// place: /{org}/{project}/{workspace}/{page}.

export const ORG_PAGES = [
  'projects',
  'resources',
  'audit',
  'connections',
  'api-keys',
  'inbox',
  'whats-new',
  // Drawn by an extension's `org.integrations` (Cloud's); not found without one.
  'integrations',
] as const
export type OrgPage = (typeof ORG_PAGES)[number]

/** Org Settings' sections, tabs on one page (boards `OrgGeneral`/`OrgMembers`), General first. */
export const ORG_SETTINGS_PAGES = ['general', 'members'] as const
export type OrgSettingsPage = (typeof ORG_SETTINGS_PAGES)[number]

/**
 * Where an org-wide link may point: a Settings section, or Connections and
 * API keys, which were Settings sections until they got their own rail items.
 * Inbox links and release notes name these; `orgDestinationPath` resolves them.
 */
export type OrgDestination = OrgSettingsPage | 'connections' | 'api-keys'

/** A project's pages, each straight under it: `/{org}/{project}/{page}`, as its menu lists them. */
export const PROJECT_PAGES = [
  'workspaces',
  'scripts-nodes',
  'shared',
  'members',
  'connections',
  'api-keys',
  'variables',
  'settings',
] as const
export type ProjectPage = (typeof PROJECT_PAGES)[number]

export const WORKSPACE_PAGES = [
  'overview',
  'workflows',
  'functions',
  'scripts-nodes',
  'runs',
  'settings',
] as const
export type WorkspacePage = (typeof WORKSPACE_PAGES)[number]

export const ACCOUNT_PAGES = ['profile', 'sessions'] as const
export type AccountPage = (typeof ACCOUNT_PAGES)[number]

/** Instance settings' tabs (self-hosted installs, instance owners only). */
export const INSTANCE_PAGES = ['general', 'features', 'owners'] as const
export type InstancePage = (typeof INSTANCE_PAGES)[number]

export type ProjectSlugs = Required<Pick<ScopeSlugs, 'org' | 'project'>>
export type WorkspaceSlugs = Required<ScopeSlugs>

/** Where a bare workspace URL goes, and where every workspace card and switcher links. */
export const DEFAULT_WORKSPACE_PAGE: WorkspacePage = 'overview'

// A URL segment at each level can't be a page a route already owns. The lists
// live in `@awaitstep/ir` so the API refuses the same slugs the router hides;
// `lib/__tests__/dashboard-paths.test.ts` checks every page name here is in them.
export { RESERVED_SLUGS, isReservedSlug } from '@awaitstep/ir'

function segment(slug: string): string {
  return encodeURIComponent(slug)
}

/**
 * A dashboard path as people read it on this deployment, host first and no
 * scheme: `app.example.com/acme`. The host is the one the app is open on.
 */
export function shownAddress(
  path: string,
  host: string = isBrowser ? window.location.host : '',
): string {
  return `${host}${path}`
}

/** The address an org's slug gives it; `…` stands in for a slug not typed yet. */
export function shownOrgAddress(org: string, host?: string): string {
  return shownAddress(`/${org || '…'}`, host)
}

/** The address a project's slug gives it, under its org's. */
export function shownProjectAddress(org: string, project: string, host?: string): string {
  return shownAddress(`/${org}/${project || '…'}`, host)
}

export function orgPath(org: string, page: OrgPage = 'projects'): string {
  return `/${segment(org)}/${page}`
}

/** Org Settings, on General (its first tab) unless another section is named. */
export function orgSettingsPath(org: string, page: OrgSettingsPage = 'general'): string {
  return `/${segment(org)}/settings/${page}`
}

export function orgDestinationPath(org: string, page: OrgDestination): string {
  return page === 'connections' || page === 'api-keys'
    ? orgPath(org, page)
    : orgSettingsPath(org, page)
}

/** A project's Members page with Add people open: the access editor, set to add someone to this project. */
export function projectMembersAddPath(slugs: ProjectSlugs): string {
  return `${projectPagePath(slugs, 'members')}?${new URLSearchParams({ access: 'add' })}`
}

/** The project URL itself, which goes on to its Workspaces page. */
export function projectPath(slugs: ProjectSlugs): string {
  return `/${segment(slugs.org)}/${segment(slugs.project)}`
}

/** One of the project's pages: `/{org}/{project}/members`, `/{org}/{project}/settings`. */
export function projectPagePath(slugs: ProjectSlugs, page: ProjectPage): string {
  return `${projectPath(slugs)}/${page}`
}

/** The project's own page: its workspaces and project pool, or the welcome while it's new. */
export function projectWorkspacesPath(slugs: ProjectSlugs): string {
  return projectPagePath(slugs, 'workspaces')
}

export function workspacePath(
  slugs: WorkspaceSlugs,
  page: WorkspacePage = DEFAULT_WORKSPACE_PAGE,
): string {
  return `${projectPath(slugs)}/${segment(slugs.workspace)}/${page}`
}

/** An extension's page in a workspace: `/{org}/{project}/{workspace}/ext/{id}/{path}`. */
export function workspaceExtensionPath(slugs: WorkspaceSlugs, id: string, path: string): string {
  return `${projectPath(slugs)}/${segment(slugs.workspace)}/ext/${extensionTail(id, path)}`
}

/** An extension's org-level page, a rail destination: `/{org}/ext/{id}/{path}`. */
export function orgExtensionPath(org: string, id: string, path: string): string {
  return `/${segment(org)}/ext/${extensionTail(id, path)}`
}

/** An extension's tab in Org Settings: `/{org}/settings/ext/{id}/{path}`. */
export function orgSettingsExtensionPath(org: string, id: string, path: string): string {
  return `/${segment(org)}/settings/ext/${extensionTail(id, path)}`
}

function extensionTail(id: string, path: string): string {
  return [id, ...path.split('/').filter(Boolean)].map(segment).join('/')
}

/** A Library's place: a workspace's, or the project's own when no workspace is named. */
export interface LibraryPlaceSlugs extends ProjectSlugs {
  workspace?: string
}

/** Scripts & nodes: `/{org}/{project}/{workspace}/scripts-nodes`, or the project's `/{org}/{project}/scripts-nodes`. */
export function libraryPath(place: LibraryPlaceSlugs): string {
  return place.workspace
    ? workspacePath({ ...place, workspace: place.workspace }, 'scripts-nodes')
    : projectPagePath(place, 'scripts-nodes')
}

/** The Library IDE, opened on an item (and one of its files), or naming a new item, when given. */
export function libraryCodePath(
  place: LibraryPlaceSlugs,
  open: { item?: string; file?: string; new?: 'module' | 'node' } = {},
): string {
  const search = new URLSearchParams()
  if (open.item) search.set('item', open.item)
  if (open.file) search.set('file', open.file)
  if (open.new) search.set('new', open.new)
  const qs = search.toString()
  return `${libraryPath(place)}/code${qs ? `?${qs}` : ''}`
}

export const WORKSPACE_SETTINGS_TABS = ['members', 'keys', 'variables'] as const
export type WorkspaceSettingsTab = (typeof WORKSPACE_SETTINGS_TABS)[number]

/**
 * Workspace settings, on a tab (`?tab=`), or General without one; `dialog`
 * also opens that tab's "New …" dialog (P6 builds them).
 */
export function workspaceSettingsPath(
  slugs: WorkspaceSlugs,
  tab?: WorkspaceSettingsTab,
  dialog?: 'key' | 'variable',
): string {
  const query = new URLSearchParams({
    ...(tab && { tab }),
    ...(dialog && { new: dialog }),
  }).toString()
  const path = workspacePath(slugs, 'settings')
  return query ? `${path}?${query}` : path
}

/**
 * Your own account — top-level, not under an org: it's the same in every org,
 * so its URL carries none. The dashboard still frames it with the rail of your
 * current organization (see `useCurrentOrg`).
 */
export function accountPath(page: AccountPage = 'profile'): string {
  return `/account/${page}`
}

/** Instance settings: General at `/instance`, Owners under it. */
export function instancePath(page: InstancePage = 'general'): string {
  return page === 'general' ? '/instance' : `/instance/${page}`
}

/**
 * The access editor on org Members (built in P5): one person's access, or
 * adding people to a project.
 */
export function accessEditorPath(
  org: string,
  target: { userId: string } | { addTo: string },
): string {
  const query =
    'userId' in target
      ? new URLSearchParams({ access: target.userId })
      : new URLSearchParams({ access: 'add', project: target.addTo })
  return `${orgSettingsPath(org, 'members')}?${query}`
}

/**
 * Variables with a dialog open: New variable, or one variable's (the page
 * opens Edit where it's set, Override where it's inherited). Resources'
 * Variables tab for the org, project settings for project slugs, the
 * workspace's Variables tab for workspace slugs.
 */
export function variableDialogPath(
  slugs: { org: string } | ProjectSlugs | WorkspaceSlugs,
  dialog: { kind: 'new' } | { kind: 'variable'; name: string },
): string {
  const query: Record<string, string> =
    dialog.kind === 'new' ? { new: 'variable' } : { variable: dialog.name }
  // Workspace settings and Resources hold variables on a tab.
  if ('workspace' in slugs) {
    return `${workspacePath(slugs, 'settings')}?${new URLSearchParams({ tab: 'variables', ...query })}`
  }
  if ('project' in slugs) {
    return `${projectPagePath(slugs, 'variables')}?${new URLSearchParams(query)}`
  }
  return `${orgPath(slugs.org, 'resources')}?${new URLSearchParams({ tab: 'variables', ...query })}`
}

export const DASHBOARD_OVERLAYS = ['inbox', 'whats-new', 'marketplace'] as const
export type DashboardOverlay = (typeof DASHBOARD_OVERLAYS)[number]

/**
 * The page you're on (path and query) with an overlay open over it (`?open=`),
 * or with none for `null`. Inbox and What's new are the rail's; the canvas
 * opens the marketplace this way so its graph stays mounted. An extension's
 * rail panel opens by its own id.
 */
export function withOverlay(
  here: string,
  overlay: DashboardOverlay | (string & {}) | null,
): string {
  // Parsed as a URL so a #fragment stays a fragment, after the query.
  const url = new URL(here, 'https://dashboard.invalid')
  if (overlay) url.searchParams.set('open', overlay)
  else url.searchParams.delete('open')
  return `${url.pathname}${url.search}${url.hash}`
}

function comparableSearch(search: unknown): string {
  if (!search || typeof search !== 'object') return ''
  return JSON.stringify(
    Object.entries(search as Record<string, unknown>)
      .filter(([key]) => key !== 'open')
      .sort(([a], [b]) => a.localeCompare(b)),
  )
}

/**
 * Whether two locations differ only by `?open=`. Opening or closing an overlay
 * stays on the page, so the editor's unsaved-changes blocker lets it through:
 * the graph is still there when the overlay closes.
 */
export function isOverlayToggle(
  current: { pathname: string; search: unknown },
  next: { pathname: string; search: unknown },
): boolean {
  return (
    current.pathname === next.pathname &&
    comparableSearch(current.search) === comparableSearch(next.search)
  )
}

/** A dashboard page with its "New …" dialog open (`?new=`): the page owning the dialog reads it. */
export function withNewDialog(
  path: string,
  dialog: 'project' | 'workspace' | 'org' | 'invite' | 'connection' | 'key' | 'variable' | 'import',
): string {
  return `${path}?${new URLSearchParams({ new: dialog })}`
}

/**
 * A workflow or function's editor in its workspace: `/{org}/{project}/{workspace}/workflows/{id}`.
 * Functions live at the same URL; the item says which it is. Lists and cards open
 * its Overview instead (`itemPagePath(…, 'overview')`), as v1's list did.
 */
export function itemPath(slugs: WorkspaceSlugs, item: { id: string }): string {
  return `${projectPath(slugs)}/${segment(slugs.workspace)}/workflows/${segment(item.id)}`
}

/** A workflow or function's own pages, beside its editor: `…/workflows/{id}/{page}`. */
export const ITEM_PAGES = ['overview', 'runs', 'deployments', 'deploy'] as const
export type ItemPage = (typeof ITEM_PAGES)[number]

export function itemPagePath(slugs: WorkspaceSlugs, item: { id: string }, page: ItemPage): string {
  return `${itemPath(slugs, item)}/${page}`
}

/** One run of a workflow: `…/workflows/{id}/runs/{runId}`. */
export function runPath(slugs: WorkspaceSlugs, item: { id: string }, runId: string): string {
  return `${itemPagePath(slugs, item, 'runs')}/${segment(runId)}`
}

/**
 * Where a just-created item opens: its editor, on the template picker for a
 * workflow, unless it starts `blank`. Templates are workflow-shaped, so a
 * function opens straight on its canvas.
 */
export function newItemPath(
  slugs: WorkspaceSlugs,
  item: { id: string; kind: 'workflow' | 'script' },
  options: { blank?: boolean } = {},
): string {
  const path = itemPath(slugs, item)
  return item.kind === 'workflow' && !options.blank ? `${path}?template=1` : path
}

/** `/dashboard`: every organization you're in, invites waiting for you, Create an organization. */
export function dashboardPath(): string {
  return '/dashboard'
}

export function invitePath(token: string): string {
  return `/invite/${segment(token)}`
}
