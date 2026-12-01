import type { PaginationParams } from './pagination.js'
import type { WorkspaceChip, WorkspacePersonRow } from './types.js'

// A project's and a workspace's own pages, one shape per section: what each
// statement in `adapters/place-pages.ts` answers.

export interface ProjectGeneralRow {
  description: string | null
  updatedAt: string
  /** Over the workspaces the viewer can open. */
  workspaces: number
  workflows: number
}

export interface ProjectWelcomeRow {
  createdAt: string
  cloudflareConnected: boolean
  orgVariables: number
  projectVariables: number
  /** Someone besides the viewer can open a workspace of it they can open too. */
  hasTeammates: boolean
}

/** What a new workspace of the project starts with. */
export interface NewWorkspaceRow {
  admins: number
  projectKeys: number
  variables: number
}

export interface WorkspaceGeneralRow {
  description: string | null
  workflows: number
  functions: number
}

export interface WorkspaceWelcomeRow {
  projectAdmins: { count: number; first: { id: string; name: string; image: string | null }[] }
  projectKeys: number
  variables: number
  shared: {
    count: number
    first: { id: string; name: string; from: Pick<WorkspaceChip, 'name' | 'colour'> }[]
  }
}

export const WORKSPACE_ITEM_FILTERS = ['all', 'deployed', 'draft', 'failing'] as const
export type WorkspaceItemFilter = (typeof WORKSPACE_ITEM_FILTERS)[number]

export interface WorkspaceItemRow {
  id: string
  name: string
  description: string | null
  deployed: boolean
  /** The newest live deploy's version number; null while nothing is live. */
  version: number | null
  shared: boolean
  /** The finished runs among the latest, newest first. */
  recentRuns: string[]
  lastRunAt: string | null
}

export interface WorkspaceItemsPage {
  data: WorkspaceItemRow[]
  nextCursor: string | null
  /** With the first page only: the ones after it add rows, not counts. */
  counts: Record<WorkspaceItemFilter, number> | null
  /** Nothing built in the workspace yet, of either kind. */
  empty: boolean
}

/** Workspace settings → Members: the list, and whether leaving has somewhere else to land. */
export interface WorkspaceMembersRow {
  people: WorkspacePersonRow[]
  /** The viewer can open another workspace of the project. */
  hasOtherWorkspaces: boolean
}

/** Where a workflow here can be moved: the project's other workspaces the viewer may edit. */
export interface MoveTargetsRow {
  targets: { id: string; slug: string; name: string }[]
  /** No other workspace of the project is open to the viewer. */
  onlyWorkspace: boolean
}

export interface MoveItemRow {
  id: string
  name: string
  kind: 'workflow' | 'script'
  deployed: boolean
  version: number | null
  shared: boolean
}

export interface MoveItemsPage {
  data: MoveItemRow[]
  nextCursor: string | null
  /** Both kinds together; with the first page only. */
  total: number | null
}

/** The reads behind those pages; `DatabaseAdapter` has each. */
export interface PlacePageReads {
  getProjectGeneral(projectId: string, viewerId: string): Promise<ProjectGeneralRow | null>
  /** The names of the workspaces the project's deletion takes with it. */
  listProjectRemoval(projectId: string, viewerId: string): Promise<string[]>
  getProjectWelcome(
    projectId: string,
    viewerId: string,
    now: string,
  ): Promise<ProjectWelcomeRow | null>
  getNewWorkspace(projectId: string, now: string): Promise<NewWorkspaceRow | null>
  getWorkspaceGeneral(workspaceId: string): Promise<WorkspaceGeneralRow | null>
  getWorkspaceWelcome(workspaceId: string, now: string): Promise<WorkspaceWelcomeRow | null>
  listWorkspaceItems(
    workspaceId: string,
    kind: 'workflow' | 'script',
    filter: WorkspaceItemFilter,
    pagination?: PaginationParams,
  ): Promise<WorkspaceItemsPage | null>
  getWorkspaceMembersPage(
    workspaceId: string,
    viewerId: string,
  ): Promise<WorkspaceMembersRow | null>
  getMoveTargets(workspaceId: string, viewerId: string): Promise<MoveTargetsRow | null>
  listMoveItems(workspaceId: string, pagination?: PaginationParams): Promise<MoveItemsPage | null>
}
