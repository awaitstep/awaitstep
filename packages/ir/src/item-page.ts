// What a workflow's or function's own page reads (`/workflows/:id/page/…`):
// one shape per section, each for that section alone.

/** The page's head and tabs, on screen whichever tab is open. */
export interface ItemHead {
  id: string
  name: string
  description: string | null
  kind: 'workflow' | 'script'
  workspaceId: string
  currentVersionId: string | null
  runCount: number
  /** Every deploy, taken-down and failed ones too. */
  deployCount: number
  /** The newest live deploy's version; null while nothing is live. */
  live: { versionId: string | null; version: number | null; locked: boolean } | null
  /** Live, and every account runs a locked version: nothing can replace one. */
  deployBlocked: boolean
  /** Changes whenever the head would; a tab's answer carries it to show the head is out of date. */
  stamp: string
}

export interface ItemRunHour {
  runs: number
  complete: number
  failed: number
}

/** What is live on one account, as the Overview's band draws it. */
export interface ItemLiveBand {
  accountId: string
  account: string
  version: number | null
  versionId: string | null
  at: string
  /** Whether a deploy there can go out: an account Deploy offers, its live version not locked. */
  redeployable: boolean
}

export interface ItemRunRow {
  id: string
  status: string
  createdAt: string
  updatedAt: string
}

/** An older library item an account runs: "redeploy to pick it up". */
export interface ItemLibraryUpdate {
  itemId: string
  name: string
  kind: 'module' | 'node'
  latest: string
  runs: string
  accountId: string
  accountName: string
}

/** The Overview's band and Recent runs. */
export interface ItemOverview {
  /** Newest first. */
  live: ItemLiveBand[]
  /** The newest live deploy can't be called (a function with no URL the API will call). */
  notCallable: boolean
  /** The newest saved version, for the not-deployed line. */
  latest: { version: number; at: string } | null
  runs24h: { all: number; failed: number; byHour: ItemRunHour[] }
  /** The day's runs that finished well: the median and slowest 5%, in ms; null with none. */
  took: { p50Ms: number | null; p95Ms: number | null }
  libraryUpdates: ItemLibraryUpdate[]
  /** Newest first, six at most. */
  recent: ItemRunRow[]
  /** Any run at all, however old. */
  ranEver: boolean
  headStamp: string
}

/** A row of the Overview's Versions card. */
export interface ItemVersionRow {
  id: string
  version: number
  locked: boolean
  /** On some account. */
  live: boolean
  /** Every account runs a locked version: nothing can go out. */
  deployBlocked: boolean
  createdAt: string
  createdByName: string | null
}

export interface ItemVersions {
  data: ItemVersionRow[]
  nextCursor: string | null
}

export interface ItemRunListRow extends ItemRunRow {
  /** Kept once its version is deleted; null on runs from before it was. */
  version: number | null
}

/** The Runs tab. */
export interface ItemRuns {
  data: ItemRunListRow[]
  nextCursor: string | null
  /** The whole list's first page only. */
  first?: { day: { all: number; failed: number }; headStamp: string }
}

export interface ItemRunStatus {
  id: string
  status: string
}

/** One row of the Deployments tab's history. */
export interface ItemDeploymentRow {
  id: string
  status: string
  versionId: string | null
  version: number | null
  connectionId: string | null
  /** Null once the account is deleted. */
  account: string | null
  createdAt: string
  createdByName: string | null
  /** What its account runs now. */
  live: boolean
  /** Deploy still offers its account. */
  offered: boolean
  /** Its own version is locked. */
  locked: boolean
  /** What its account runs now is locked: nothing replaces it there. */
  accountLocked: boolean
}

/** A live card above the history. */
export interface ItemLiveDeployment {
  accountId: string
  account: string
  version: number | null
  deployedAt: string
  deployedByName: string | null
  /** The project no longer deploys to this account. */
  dropped: boolean
}

/** The Deployments tab. */
export interface ItemDeployments {
  data: ItemDeploymentRow[]
  nextCursor: string | null
  /** The first page only. */
  first?: { live: ItemLiveDeployment[]; headStamp: string }
}

/** What a history row's drawer adds when it opens. */
export interface ItemDeploymentDetail {
  serviceName: string
  error: string | null
  startedAt: string | null
  cancelledByName: string | null
}

/** Take down's choices: what is live on each account, newest first. */
export interface ItemLiveAccount {
  accountId: string
  account: string
  version: number | null
  deployedAt: string
}

/** What Delete takes with it. */
export interface ItemRemoval {
  versions: number
  runs: number
}
