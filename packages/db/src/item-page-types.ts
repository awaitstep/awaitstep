import type {
  WorkflowCustomNode,
  WorkflowCustomNodeReach,
  WorkflowCustomNodeTemplate,
} from './library-types.js'
import type { PaginatedResult, PaginationParams } from './pagination.js'
import type { RunHour, RunsByWorkflowFilter, WorkflowLibraryUpdate } from './types.js'

// A workflow's or function's own page, one shape per section: what each
// statement in `adapters/item-page.ts` answers. The API's shapes are
// `@awaitstep/ir`'s, which this package stands apart from.

export interface ItemHeadRow {
  id: string
  name: string
  description: string | null
  kind: 'workflow' | 'script'
  workspaceId: string
  currentVersionId: string | null
  runCount: number
  deployCount: number
  live: { versionId: string | null; version: number | null; locked: boolean } | null
  deployBlocked: boolean
  /** Live, but on no account its project still uses. */
  dropped: boolean
  /** A function's only. */
  httpOff?: boolean
  /** A function's only. */
  noUrl?: boolean
  stamp: string
}

export interface ItemRunFields {
  id: string
  status: string
  createdAt: string
  updatedAt: string
}

export interface ItemOverviewRow {
  live: {
    accountId: string
    account: string
    version: number | null
    versionId: string | null
    at: string
    redeployable: boolean
  }[]
  /** Live, but on no account its project still uses. */
  dropped: boolean
  /** A function's newest live deploy on an account its project uses, to judge whether it can be called. Never leaves the API. */
  callTarget: { serviceUrl: string | null; provider: string } | null
  latest: { version: number; at: string } | null
  runs24h: { all: number; failed: number; byHour: RunHour[] }
  took: { p50Ms: number | null; p95Ms: number | null }
  libraryUpdates: WorkflowLibraryUpdate[]
  recent: ItemRunFields[]
  ranEver: boolean
  headStamp: string
}

export interface ItemVersionFields {
  id: string
  version: number
  locked: boolean
  live: boolean
  deployBlocked: boolean
  createdAt: string
  createdByName: string | null
}

export interface ItemRunListFields extends ItemRunFields {
  version: number | null
}

export interface ItemRunsPage {
  data: ItemRunListFields[]
  nextCursor: string | null
  /** The whole list's first page only. */
  first?: { day: { all: number; failed: number }; headStamp: string }
}

export interface ItemDeploymentFields {
  id: string
  status: string
  versionId: string | null
  version: number | null
  connectionId: string | null
  account: string | null
  createdAt: string
  createdByName: string | null
  live: boolean
  offered: boolean
  locked: boolean
  accountLocked: boolean
}

export interface ItemLiveDeploymentFields {
  accountId: string
  account: string
  version: number | null
  deployedAt: string
  deployedByName: string | null
  dropped: boolean
}

export interface ItemDeploymentsPage {
  data: ItemDeploymentFields[]
  nextCursor: string | null
  first?: { live: ItemLiveDeploymentFields[]; headStamp: string }
}

export interface ItemDeploymentDetailRow {
  serviceName: string
  error: string | null
  startedAt: string | null
  cancelledByName: string | null
}

export interface ItemLiveAccountRow {
  accountId: string
  account: string
  /** Null once the version is deleted; a deleted version is never locked. */
  versionId: string | null
  version: number | null
  deployedAt: string
  locked: boolean
}

/** An account whose live version is locked, so Delete is refused. */
export interface ItemLockedLiveRow {
  accountId: string
  account: string
  versionId: string
  version: number
}

/** Who calls a workflow or function: how many, and up to two names for the sentence. */
export interface WorkflowCallers {
  count: number
  /** Only callers the viewer may see; the rest are in `count` alone. */
  first: string[]
}

/**
 * Who reads the callers: a person, or an access key as its creator. A caller is
 * named only in a workspace they can open and, for a workspace key, one of
 * the key's own (`workspaceIds`).
 */
export interface CallerViewer {
  userId: string
  workspaceIds?: readonly string[]
}

/** What Delete takes with it, what refuses it (locked live versions, or being deployed at all), and who calls it. */
export interface ItemRemovalRow {
  versions: number
  runs: number
  lockedLive: ItemLockedLiveRow[]
  /** The delete's own rule (`stillDeployed`), so the dialog and the delete never disagree. */
  deployed: boolean
  /** Who calls it: their next deploy breaks when it goes. */
  calledBy: WorkflowCallers
}

/** Deploy's head and summary: what goes out, and what it replaces on each account. */
export interface ItemDeployRow {
  name: string
  kind: 'workflow' | 'script'
  /** The version named, else the latest save; null when there is none. */
  version: { id: string; number: number; latest: boolean; locked: boolean; draft: boolean } | null
  live: { accountId: string; version: number | null; locked: boolean; deployedAt: string }[]
}

/** An account the item is live on, and where it answers there. The URL never leaves the API. */
export interface ItemRunTargetRow {
  accountId: string
  account: string
  version: number | null
  serviceUrl: string | null
  provider: string
}

/** An account of the item's project with the item's own settings on it. */
export interface ItemDeployAccountRow {
  accountId: string
  account: string
  provider: string
  /** The stored settings, as saved; null when the item has none there. */
  config: string | null
  /** The item's legacy `deployConfig` (JSON), what it deploys with when nothing is stored. */
  legacy: string | null
  /** The settings the deploy live there went out with (JSON); null with none live. */
  liveConfig: string | null
}

/** The item's variables, and the graph that may declare some while it has none stored. */
export interface ItemEnvVarsRow {
  envVars: string | null
  ir: string | null
}

/** The nodes an editor may draw beyond the instance's own. */
export interface ItemNodesRow {
  /** The definitions the organization installed, as their bundles hold them. */
  installed: Record<string, unknown>[]
  custom: WorkflowCustomNode[]
}

/** The nodes a version's graph places. */
export interface ItemPlacedNodesRow extends ItemNodesRow {
  types: string[]
}

/** The graph a run took, with what its nodes are; `ir` is null once its version is deleted. */
export interface ItemRunGraphRow extends ItemPlacedNodesRow {
  ir: string | null
}

export interface ItemNodeTemplateRows {
  installed: { nodeId: string; templates: Record<string, string | null> }[]
  custom: WorkflowCustomNodeTemplate[]
}

/** What an open Code editor compares itself with. */
export interface ItemCodeChangesRow {
  files: { path: string; hash: string }[]
  /** The latest version; its graph only when `stamp` is not the one already known. */
  version: { id: string; stamp: string; ir: string | null } | null
}

/** The reads behind a workflow's or function's own page, one statement each. */
export interface ItemPageReads {
  getItemHead(workflowId: string): Promise<ItemHeadRow | null>
  /** `versionId`: the version to deploy, when it isn't the latest save. */
  getItemDeploy(workflowId: string, versionId: string | null): Promise<ItemDeployRow | null>
  /**
   * Where the item is live on its project's accounts, newest deploy first: what a run or a call may
   * name, once an account however many connections reach it. `dropped`: every connection it is live on
   * instead, those the project no longer uses too.
   */
  listItemRunTargets(
    workflowId: string,
    options?: { dropped?: boolean },
  ): Promise<ItemRunTargetRow[]>
  /**
   * The account a screen starts on and the item's settings there. `asked`:
   * that account while the project has it, else its workspace's (or project's)
   * own. `any`: one it is live on, else the project's first, before none.
   */
  getItemDeployAccount(
    workflowId: string,
    pick: { asked: string | null } | { any: true },
  ): Promise<ItemDeployAccountRow | null>
  getItemEnvVars(workflowId: string): Promise<ItemEnvVarsRow | null>
  /** The nodes the version places (else the latest save), and what each is. */
  getItemPlacedNodes(
    workflowId: string,
    versionId: string | null,
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemPlacedNodesRow>
  /** A run's version's graph and the nodes it places, found from the run. */
  getItemRunGraph(
    workflowId: string,
    runId: string,
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemRunGraphRow>
  /** Every installed and Library node the item may place. */
  getItemNodes(workflowId: string, reach: WorkflowCustomNodeReach): Promise<ItemNodesRow>
  getItemNodeTemplates(
    workflowId: string,
    named: { nodeIds: string[]; itemIds: string[] },
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemNodeTemplateRows>
  /** `known`: the stamp of the version the caller has, whose graph is not read again. */
  getItemCodeChanges(workflowId: string, known: string | null): Promise<ItemCodeChangesRow>
  /** One version's graph, as stored; null when the workflow has no such version. */
  getItemGraph(workflowId: string, versionId: string): Promise<string | null>
  getItemOverview(workflowId: string, now: Date): Promise<ItemOverviewRow | null>
  listItemVersions(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ItemVersionFields>>
  listItemRuns(
    workflowId: string,
    now: Date,
    pagination?: PaginationParams,
    filter?: RunsByWorkflowFilter,
  ): Promise<ItemRunsPage>
  /** The named runs of the workflow; another's, or a deleted one, is left out. */
  listItemRunStatuses(
    workflowId: string,
    runIds: string[],
  ): Promise<{ id: string; status: string }[]>
  listItemDeployments(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<ItemDeploymentsPage>
  getItemDeployment(
    workflowId: string,
    deploymentId: string,
  ): Promise<ItemDeploymentDetailRow | null>
  /** What is live on each account, newest first. */
  listItemLiveAccounts(workflowId: string): Promise<ItemLiveAccountRow[]>
  /**
   * What deleting it takes with it, what refuses it, and who calls it (named
   * only where `viewer` may see them).
   */
  getItemRemoval(workflowId: string, viewer: CallerViewer): Promise<ItemRemovalRow | null>
  /**
   * Who calls it — every workspace's callers, or only other workspaces' (what
   * unsharing it breaks) — as a count and up to two names `viewer` may see,
   * in one statement.
   */
  getWorkflowCallers(
    workflowId: string,
    viewer: CallerViewer,
    options?: { otherWorkspacesOnly?: boolean },
  ): Promise<WorkflowCallers>
}
