// What a workflow's or function's own page reads (`/workflows/:id/page/…`):
// one shape per section, each for that section alone.

import type { NodeDefinition } from './node-definition.js'
import type { DeployConnections } from './connections.js'
import type { TriggerInput } from './trigger/inputs.js'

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
  /** Live, but only on accounts its project no longer uses: it can be taken down there, not started. */
  dropped: boolean
  /** A function's only: live, and on every account its project uses the live version's Trigger node has HTTP off, so no call is answered. */
  httpOff?: boolean
  /** A function's only: live, and no account of its project's it is live on has a URL to call it at (no workers.dev, no route). */
  noUrl?: boolean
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
  /** Live, but only on accounts its project no longer uses: a call to its run URL is refused. */
  dropped: boolean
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
  /** The version live there, to unlock it; null once that version is deleted. */
  versionId: string | null
  version: number | null
  deployedAt: string
  /** Its live version is locked: Take down is refused there. */
  locked: boolean
}

/** What names an item above its page, and the workspace it is in. */
export interface ItemPlace {
  id: string
  name: string
  kind: 'workflow' | 'script'
  workspaceId: string
}

/** What is live on one account, as Deploy compares with it. */
export interface ItemDeployLive {
  accountId: string
  version: number | null
  /** Its version is locked: nothing can replace it. */
  locked: boolean
  deployedAt: string
}

/** Deploy's head and summary. */
export interface ItemDeploy {
  name: string
  kind: 'workflow' | 'script'
  /** The version named, else the latest save; null when there is none. */
  version: {
    id: string
    number: number
    latest: boolean
    /** Locked: it can't be deployed until a person unlocks it. */
    locked: boolean
    /** The latest save, live on no account. */
    draft: boolean
  } | null
  live: ItemDeployLive[]
}

/** The accounts Deploy offers. */
export type ItemDeployAccounts = Pick<DeployConnections, 'connections' | 'defaultId'>

/** The workflow's running deploy, as the Deploy page shows it; null while none is in flight. */
export interface ItemDeployInFlight {
  deploymentId: string
  /** `deploying`, `uploading` or `cancelling`. */
  status: string
  /** The version being deployed; null once the version is deleted. */
  version: number | null
  /** The account it deploys to; null once the account is deleted. */
  accountName: string | null
  /** Who started it; null once they're removed. */
  startedByName: string | null
  startedAt: string | null
}

/** An account a run may be started on. */
export interface ItemRunTarget {
  accountId: string
  account: string
  version: number | null
}

/** An account a function may be called on. */
export interface ItemCallTarget extends ItemRunTarget {
  /** AwaitStep can call it at its URL. */
  callable: boolean
}

/** A workflow or function a call node's picker lists: one the item may call. */
export interface ItemCallOption {
  id: string
  name: string
  /** The workspace that shares it; null when it is in the item's own. */
  sharedFrom: string | null
  /** Its workspace's slug, for the link that opens it. */
  workspaceSlug: string
  /** The accounts it is live on, with the version live there. */
  liveOn: { account: string; version: number | null }[]
}

/** The target a call node picked, as its closed picker and summary line show it. */
export type ItemCallPicked = Pick<ItemCallOption, 'id' | 'name' | 'workspaceSlug' | 'liveOn'>

/**
 * What a call node's inputs form draws: the inputs the picked target's
 * current version takes from a call (its Trigger node's, none when it
 * declares none or reads them from the query string).
 */
export interface ItemCallInputs {
  inputs: TriggerInput[]
}

/** The canvas's open Bindings list. */
export interface ItemBindings {
  /** The account its resources are set on; null while the project has none. */
  account: { id: string; name: string } | null
  /** The resource each binding uses there, by the binding's name. */
  resources: Record<string, unknown>
  /** Queues the project's handler modules consume. */
  consumedQueues: string[]
  /** The project uses handler modules, so there is no trigger code to convert. */
  handlerModules: boolean
  /**
   * Bindings that test sessions reach through a database set here: the kinds
   * that take one, and the names that have one, never its address. `elsewhere`
   * holds the ones only project files or Library code use, which the canvas
   * can't find by itself. Null where test sessions need none.
   */
  testDatabases: {
    kinds: string[]
    set: string[]
    elsewhere: { name: string; kind: string }[]
  } | null
}

/** Why the editor's Test button is off for the workflow as saved; null when a session can start. */
export interface ItemTestStart {
  blocked: string | null
}

/** A binding the provider's own project file declares (`providers/cloudflare.ts`), for the Bindings panel. */
export interface ItemProfileBinding {
  name: string
  kind: string
  resourceName?: string
}

/** The editor's environment variables dialog. */
export interface ItemEnvVars {
  /** As stored, secrets masked. */
  envVars: string | null
  /** Names the latest save declares, while nothing is stored. */
  declared: { name: string; secret: boolean }[]
}

/** A published Library node the item's graph may place. */
export interface ItemCustomNode {
  itemId: string
  owner: 'workspace' | 'project'
  version: string
  definition: NodeDefinition
}

/** The nodes an editor offers, beyond the built-in ones it carries itself. */
export interface ItemNodes {
  nodes: NodeDefinition[]
  custom: ItemCustomNode[]
}

/** The nodes a version places; a type in `types` with no definition is one that no longer exists. */
export interface ItemPlacedNodes extends ItemNodes {
  types: string[]
}

/** What an open Code editor compares itself with, every few seconds. */
export interface ItemCodeChanges {
  files: { path: string; hash: string }[]
  version: {
    id: string
    /** Moves with every save of the version. */
    stamp: string
    /** Null when `stamp` is the one the caller named. */
    graphHash: string | null
  } | null
}

/** What Delete takes with it. */
export interface ItemRemoval {
  versions: number
  runs: number
  /** Accounts whose live version is locked: Delete is refused while any is. */
  lockedLive: ItemLockedLive[]
  /** Still deployed, or being deployed, on an account: Delete is refused until it is taken down. */
  deployed: boolean
  /** Who calls it, whose next deploy breaks when it goes. */
  calledBy: ItemCallers
}

/**
 * Who calls a workflow or function: how many, and up to two names, enough for
 * the sentence "Called by Order Flow and 2 more".
 */
export interface ItemCallers {
  count: number
  first: string[]
}

/** Who unsharing it breaks: callers in other workspaces, which no longer reach it. */
export type ItemUnshareImpact = ItemCallers

/** An account whose live version is locked, and that version, to unlock it. */
export interface ItemLockedLive {
  accountId: string
  account: string
  versionId: string
  version: number
}

/** Something to read after a workflow's names in code were switched: a node, or a project file. */
export interface NameSwitchReview {
  /** The node to open; null for a project file. */
  nodeId: string | null
  /** The node's name as the canvas shows it, or the file's path. */
  name: string
  message: string
}

/**
 * Whether to offer an older workflow lowercase names in code
 * (`GET /workflows/:id/page/name-switch`).
 */
export interface NameSwitchOffer {
  /** One node whose name in code would change; null when no name would, or the workflow has lowercase names. */
  example: { from: string; to: string } | null
  /** Someone chose to keep the older names: the offer is made only where it is asked for. */
  kept: boolean
}

/** What switching would change (`GET /workflows/:id/page/name-switch/changes`). */
export interface NameSwitchChanges {
  renamed: { nodeId: string; name: string; from: string; to: string }[]
  /** What the switched workflow could not run with: the switch is refused until each is fixed. */
  fixFirst: NameSwitchReview[]
  /** What the rewrite was not sure of: read after the switch. */
  review: NameSwitchReview[]
  /** The version the switch would be saved as. */
  savesAs: number
  /** The graph this was worked out from: the switch is refused when it is no longer the latest. */
  graphHash: string
}

/** The switch, saved (`POST /workflows/:id/page/name-switch`). */
export interface NameSwitchDone {
  version: number
  graphHash: string
  review: NameSwitchReview[]
}
