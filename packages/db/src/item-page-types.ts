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
  /** A function's newest live deploy, to judge whether it can be called. Never leaves the API. */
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
  version: number | null
  deployedAt: string
}

/** The reads behind a workflow's or function's own page, one statement each. */
export interface ItemPageReads {
  getItemHead(workflowId: string): Promise<ItemHeadRow | null>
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
  /** What deleting it takes with it. */
  getItemRemoval(workflowId: string): Promise<{ versions: number; runs: number } | null>
}
