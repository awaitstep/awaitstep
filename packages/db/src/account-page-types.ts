import type { PaginatedResult, PaginationParams } from './pagination.js'
import type { ProjectConnectionRow, ProjectWorkspaceConnectionRow } from './types.js'

/** A project's account as its Connections page draws it; its credentials are not read. */
export type ProjectAccountRow = Omit<ProjectConnectionRow, 'addedAt'>

/** Over every account of the project, with the first page only. */
export interface ProjectAccountTotals {
  /** Shared accounts the project may use. */
  available: number
  /** Its own. */
  owned: number
  /** Shared accounts since restricted to other projects. */
  gone: number
  /** With no account yet: the organization's accounts it could add. */
  addable: number | null
}

export interface ProjectAccountsPage extends PaginatedResult<ProjectAccountRow> {
  totals: ProjectAccountTotals | null
}

/** An account a workspace may be set to. */
export interface AccountOptionRow {
  id: string
  name: string
  isDefault: boolean
}

/** An account the project's default may be; one not `attached` is added first. */
export interface DefaultAccountOptionRow {
  id: string
  name: string
  scope: 'shared' | 'project'
  attached: boolean
}

/** What removing an account from a project changes. */
export interface AccountRemovalRow {
  /** The workspaces set to it that the viewer can open, by name. */
  workspaces: string[]
  /** The project's workflows live on it: all of them counted, the first few the viewer can open named. */
  live: { count: number; first: { id: string; name: string; workspaceSlug: string }[] }
}

/** What a project's Connections page and the account pickers read, one statement each. */
export interface AccountPageReads {
  /** The default first, then by name; the cursor is `encodeNameCursor`'s. */
  pageProjectAccounts(
    projectId: string,
    viewerId: string,
    page?: PaginationParams,
  ): Promise<ProjectAccountsPage>
  /** Where each workspace the viewer can open deploys; none while the project has no account. */
  pageWorkspaceAccounts(
    projectId: string,
    viewerId: string,
    page?: PaginationParams,
  ): Promise<PaginatedResult<ProjectWorkspaceConnectionRow>>
  listAccountOptions(projectId: string): Promise<AccountOptionRow[]>
  listDefaultAccountOptions(projectId: string): Promise<DefaultAccountOptionRow[]>
  getAccountRemoval(
    projectId: string,
    connectionId: string,
    viewerId: string,
  ): Promise<AccountRemovalRow>
}
