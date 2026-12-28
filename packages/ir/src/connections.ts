// Cloudflare connections (B9): which projects an account serves and whether
// its token still works, as the API answers them.

/** `unchecked` until the first check: created before B9, or never reachable. */
export type ConnectionTokenStatus = 'active' | 'invalid' | 'unchecked'

/** A token is re-checked once a day, a bounded number per maintenance tick. */
export const TOKEN_RECHECK_MS = 24 * 60 * 60 * 1000
export const TOKEN_CHECKS_PER_TICK = 20

/** A connection as `GET /connections` lists it. */
export interface ConnectionSummary {
  id: string
  provider: string
  name: string
  /** Set when the instance operates it: no account behind it, and nothing about it can be changed. */
  managed?: true
  /** Null when the person has been removed from the instance. */
  createdByName: string | null
  /** Last four characters of the account id; the only account detail the list carries. */
  accountSuffix: string | null
  /** Serves every project, including ones created later. */
  allProjects: boolean
  /** The projects it serves that the caller can see (empty when `allProjects`). */
  projects: { id: string; name: string; slug: string }[]
  /** How it authenticates: an API token, or an OAuth grant that renews itself. */
  authKind?: 'api-token' | 'oauth'
  /** False when an OAuth grant lacks every Workers deploy scope; API tokens are optimistic. */
  canDeploy?: boolean
  /** Projects it serves that the caller can't see. */
  hiddenProjects: number
  tokenStatus: ConnectionTokenStatus
  /** Null: no expiry, or not known yet. */
  tokenExpiresAt: string | null
  tokenCheckedAt: string | null
  deployments: { count: number; lastAt: string | null }
  createdAt: string
  updatedAt: string
}

/**
 * One of the organization's own accounts as `GET /connections/accounts`
 * lists it: only what an accounts page shows, never the credentials.
 */
export interface ConnectionAccount {
  id: string
  name: string
  /** Last four characters of the account id; null when the stored value cannot be read. */
  accountSuffix: string | null
  /** How it authenticates: an API token, or an OAuth grant that renews itself. */
  authKind: 'api-token' | 'oauth'
  /** False when an OAuth grant lacks every Workers deploy scope; API tokens are optimistic. */
  canDeploy: boolean
  tokenStatus: ConnectionTokenStatus
}

/**
 * Whether a listed connection serves the project — what `POST /deploy`
 * holds a new deploy to. Read from the list a person can see: a project
 * they are deploying in is one they can see, so it is named when served.
 */
export function connectionServes(
  connection: Pick<ConnectionSummary, 'allProjects' | 'projects'>,
  projectId: string,
): boolean {
  return connection.allProjects || connection.projects.some((p) => p.id === projectId)
}

/** Whether deploys with a token of this status and expiry can still work at `now`. */
export function tokenUsable(
  status: ConnectionTokenStatus,
  expiresAt: string | null,
  now: Date,
): boolean {
  if (status === 'invalid') return false
  return expiresAt === null || new Date(expiresAt).getTime() > now.getTime()
}

/** Who a project's account belongs to: shared by the organization, or the project's own. */
export type ProjectConnectionScope = 'shared' | 'project'

/** One of the accounts a project deploys to (`GET /projects/:id/connections`, board 23a). */
export interface ProjectConnection {
  id: string
  provider: string
  name: string
  /** Set when the instance operates it: no account behind it, and nothing about it can be changed. */
  managed?: true
  /** Last four characters of the account id. */
  accountSuffix: string | null
  /** Who connected the account; null when they've been removed from the instance. */
  createdByName: string | null
  scope: ProjectConnectionScope
  tokenStatus: ConnectionTokenStatus
  tokenExpiresAt: string | null
  /** How it authenticates: an API token, or an OAuth grant that renews itself. */
  authKind?: 'api-token' | 'oauth'
  /** False when an OAuth grant lacks every Workers deploy scope. */
  canDeploy?: boolean
  isDefault: boolean
  /**
   * False for a shared account an org admin has since restricted to other
   * projects: it stays listed, but Deploy refuses it until it is available again.
   */
  available: boolean
  /** This project's successful deployments with it. */
  deployments: { count: number; lastAt: string | null }
  /** The workspaces whose workflows have deployed with it, by name. */
  deployedFrom: string[]
  addedAt: string
}

/** Where a workspace deploys: its own account, the project default, or nowhere yet. */
export type WorkspaceConnectionSource = 'override' | 'default' | 'none'

/** A row of *Where each workspace deploys*. */
export interface ProjectWorkspaceConnection {
  workspaceId: string
  name: string
  /** The account the workspace deploys to; null when it has none. */
  connectionId: string | null
  connectionName: string | null
  source: WorkspaceConnectionSource
  /** The workspace's latest successful deployment, with any account. */
  lastDeployAt: string | null
}

export interface ProjectConnections {
  connections: ProjectConnection[]
  workspaces: ProjectWorkspaceConnection[]
}

/**
 * What a Settings page shows of a project's accounts
 * (`GET /projects/:id/connections/summary`): its default, and with
 * `?workspaceId=` where that workspace deploys.
 */
export type ProjectConnectionSummary =
  | {
      /** The project's default account, while it can still deploy with it; null with none. */
      default: { id: string; name: string; accountSuffix: string | null } | null
      workspace?: never
    }
  | {
      /** With `?workspaceId=`: where that workspace deploys, and only that. */
      workspace: Pick<ProjectWorkspaceConnection, 'connectionId' | 'connectionName' | 'source'>
      default?: never
    }

/**
 * An organization account as the project's *Add connection* lists it (23b):
 * already added, available to add, or restricted to other projects.
 */
export type AvailableConnectionState = 'added' | 'available' | 'restricted'

export interface AvailableConnection {
  id: string
  provider: string
  name: string
  accountSuffix: string | null
  tokenStatus: ConnectionTokenStatus
  tokenExpiresAt: string | null
  state: AvailableConnectionState
  /** For a restricted account: the projects it serves that the reader can see, by name. */
  restrictedTo: string[]
}

/**
 * What is live on one account a workflow was deployed with: that account's
 * newest successful deployment.
 */
export interface LiveDeployment {
  /** The account (connection). */
  id: string
  name: string
  deploymentId: string
  /** Whether AwaitStep can call it there (a function's workers.dev URL); the URL is never sent. */
  callable: boolean
  /** Null once the version is deleted; `version` still says which it was. */
  versionId: string | null
  version: number | null
  versionLocked: boolean
  deployedAt: string
  deployedByName: string | null
}

/** The accounts Deploy offers for a workflow, with the one already chosen. */
export interface DeployConnections {
  connections: Pick<
    ProjectConnection,
    | 'id'
    | 'provider'
    | 'managed'
    | 'name'
    | 'accountSuffix'
    | 'scope'
    | 'tokenStatus'
    | 'tokenExpiresAt'
    | 'authKind'
    | 'canDeploy'
  >[]
  /** The workflow's workspace's account, else the project default; null when neither is set. */
  defaultId: string | null
  /**
   * What is live on each account the workflow was deployed with, latest first —
   * the only accounts a trigger may name, whether or not the project still has them.
   */
  deployedWith: LiveDeployment[]
}

/** Why a project's connection write was refused, as the API answers it. */
export const PROJECT_CONNECTION_REASONS = {
  notProjects:
    'That account isn’t one of this project’s. Add it on the project’s Connections page.',
  notAvailable:
    'That account isn’t available to this project. Ask an organization admin to make it available.',
  ownedOnly:
    'Only an account this project owns can be changed here. Shared accounts are changed in the organization’s Connections.',
  stillDeployed: (workflows: string[], elsewhere = 0) => {
    const total = workflows.length + elsewhere
    const who =
      workflows.length === 1 && elsewhere === 0
        ? `${workflows[0]} is`
        : workflows.length === 0
          ? `${total === 1 ? '1 workflow in another project is' : `${total} workflows in other projects are`}`
          : `${total} workflows are`
    return `${who} still deployed with this account. Take ${total === 1 ? 'it' : 'them'} down first, or the workers keep running with no way to stop them from here.`
  },
  defaultChanged: 'Someone changed the default at the same time. Reload and try again.',
} as const

const deployed = (n: number, where: string) =>
  `${n === 1 ? `1 workflow or function ${where} is` : `${n} workflows or functions ${where} are`} still deployed. Take ${n === 1 ? 'it' : 'them'} down first`

/**
 * Why a delete or a move was refused: something is still deployed, and going ahead would leave its Worker
 * running on Cloudflare with nothing here to take it down.
 */
export const STILL_DEPLOYED_REASONS = {
  workflow: 'It is still deployed. Take it down from every account first.',
  /** A workspace or a project being deleted. */
  inside: (n: number) => `${deployed(n, 'in it')}.`,
  /** A project being moved: its Workers report, and are taken down, in the organization they were deployed in. */
  move: (n: number) => `${deployed(n, 'in it')}, then deploy again after the move.`,
  /**
   * An organization's account being deleted, naming the first few workflows: a delete anyway records them
   * as down here and leaves their Workers on the account.
   */
  account: (n: number, names: readonly string[] = [], anyway = true) => {
    const named = names.length === 0 ? '' : ` (${names.join(', ')}${n > names.length ? ', …' : ''})`
    return anyway
      ? `${deployed(n, 'on this account')}${named}, or delete the account anyway and remove ${n === 1 ? 'its worker' : 'their workers'} in Cloudflare.`
      : `${deployed(n, 'on this account')}${named}, or the workers keep running with no way to stop them from here.`
  },
  /** Deleting an account anyway while a locked version is live on it. */
  accountLocked:
    'A locked version is live on this account. Unlock it before deleting the account anyway.',
  /** Deleting an account anyway while a deploy to it is on its way: that one ends live. */
  accountDeploying: 'A deploy to this account is still on its way. Try again once it finishes.',
  /** A token given for an account whose saved one can't be read: the two can't be compared. */
  accountUnknown: (n: number) =>
    `${deployed(n, 'on this account')}, or remove ${n === 1 ? 'it' : 'them'} here: its saved account can’t be read, so a new account ID can’t be checked against it.`,
  /** A connection being given another account's id: a takedown would look for the Workers there. */
  accountChange: (n: number) =>
    `${deployed(n, 'on this account')}, before it is pointed at another account.`,
} as const
