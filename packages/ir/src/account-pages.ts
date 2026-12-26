import type { AvailableConnection, ConnectionSummary, ProjectConnection } from './connections.js'

// The accounts pages and their dialogs, as the dashboard reads them.

/** A card on the organization's Connections page. */
export interface OrgAccountCard extends Pick<
  ConnectionSummary,
  | 'id'
  | 'name'
  | 'createdByName'
  | 'accountSuffix'
  | 'allProjects'
  | 'hiddenProjects'
  | 'tokenStatus'
  | 'tokenExpiresAt'
  | 'deployments'
> {
  authKind: 'api-token' | 'oauth'
  canDeploy: boolean
  /** The projects it serves that the viewer can see (empty when `allProjects`). */
  projects: { id: string; name: string }[]
}

/** A row of a project's Connections page. */
export interface ProjectAccount extends Pick<
  ProjectConnection,
  | 'id'
  | 'name'
  | 'accountSuffix'
  | 'createdByName'
  | 'scope'
  | 'tokenStatus'
  | 'tokenExpiresAt'
  | 'isDefault'
  | 'available'
  | 'deployments'
  | 'deployedFrom'
> {
  authKind: 'api-token' | 'oauth'
  canDeploy: boolean
}

/** Over every account of the project. */
export interface ProjectAccountCounts {
  /** Shared accounts the project may use. */
  available: number
  /** Its own. */
  owned: number
  /** Shared accounts since restricted to other projects. */
  gone: number
  /** With no account yet: the organization's accounts it could add. */
  addable: number | null
}

export interface ProjectAccountsPage {
  data: ProjectAccount[]
  nextCursor: string | null
  /** With the first page only. */
  totals: ProjectAccountCounts | null
}

/** An account a workspace may be set to. */
export interface AccountOption {
  id: string
  name: string
  isDefault: boolean
}

/** An account the project's default may be; one not `attached` is added first. */
export interface DefaultAccountOption {
  id: string
  name: string
  scope: ProjectConnection['scope']
  attached: boolean
}

/** What removing an account from a project changes, for its confirm. */
export interface AccountRemoval {
  /** The workspaces set to it, which go back to the project's default. */
  workspaces: string[]
  /** The project's workflows live on it, the first few named. */
  live: { count: number; first: { id: string; name: string; workspaceSlug: string }[] }
}

/** One of the organization's accounts in Add connection. */
export type AddableAccount = Pick<
  AvailableConnection,
  'id' | 'name' | 'accountSuffix' | 'tokenStatus' | 'tokenExpiresAt' | 'state' | 'restrictedTo'
>

/** Project settings' account. */
export interface DefaultAccount {
  account: { id: string; name: string; accountSuffix: string | null } | null
}
