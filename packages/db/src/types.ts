import type { InferSelectModel } from 'drizzle-orm'
import type { workflows } from './schema/sqlite/workflows.js'
import type { workflowVersions } from './schema/sqlite/versions.js'
import type { connections } from './schema/sqlite/connections.js'
import type { workflowRuns } from './schema/sqlite/runs.js'
import type { workflowRunSteps } from './schema/sqlite/run-steps.js'
import type { deployments } from './schema/sqlite/deployments.js'
import type { apiKeys } from './schema/sqlite/api-keys.js'
import type { envVars } from './schema/sqlite/env-vars.js'
import type { projects } from './schema/sqlite/projects.js'
import type { workspaces } from './schema/sqlite/workspaces.js'
import type { installedNodes } from './schema/sqlite/installed-nodes.js'
import type { deploymentConfigs } from './schema/sqlite/deployment-configs.js'
import type { workflowFiles } from './schema/sqlite/workflow-files.js'
import type { testSessions } from './schema/sqlite/test-sessions.js'
import type { invitation } from './schema/sqlite/auth.js'
import type {
  projectMembers,
  workspaceMembers,
  invitationPlaces,
  accessRequests,
} from './schema/sqlite/access.js'

/**
 * `workspaceId` is always set: the migration filled it and the adapter never
 * writes null. SQLite's column stays nullable only because adding NOT NULL
 * there means rebuilding the table (the Phase-2 cleanup migration).
 */
export type Workflow = Omit<
  InferSelectModel<typeof workflows>,
  // Whether the older names in code are kept is read by its own statement, never with the row.
  'workspaceId' | 'olderNamesKeptAt'
> & {
  workspaceId: string
}

/** A project-owned file; `hash` is the content hash the API serves as its ETag. */
export type WorkflowFile = InferSelectModel<typeof workflowFiles>
/** A project file without its text: what a listing needs. */
export type WorkflowFileSummary = Omit<WorkflowFile, 'source'>

export interface UpsertWorkflowFileData {
  id: string
  workflowId: string
  path: string
  source: string
  hash: string
  /** UTF-8 byte size of `source`. */
  size: number
}

/** A disposable worker running a workflow before it is deployed. */
export type TestSession = InferSelectModel<typeof testSessions>
export type TestSessionStatus = TestSession['status']

/** What a session is recorded with, before its container exists. */
export interface ReserveTestSessionData {
  id: string
  workflowId: string
  versionId?: string | null
  userId: string
  runtime: TestSession['runtime']
  containerId: string
  /** Manifest of the project files the session is built from: `{ path: hash }`, at most 100. */
  files?: Record<string, string> | null
  /** The keyed fingerprint of what the session runs; a start reuses it only on a match. */
  sourceHash?: string | null
  /** The Trigger node schedules the session's code holds, without their params. */
  schedules?: readonly { cron: string; timezone: string }[] | null
}

/**
 * The instants that separate a live session from an expired one. Produced by
 * the API's session policy, so TTL is never stored on a row: queries that
 * select live sessions compare strictly after these, and the reaper's query
 * compares at-or-before them — exact complements, so the two can never
 * disagree about a session on the boundary.
 */
export interface TestSessionCutoffs {
  /** A running session used at or before this is idle. */
  idle: string
  /** A session created at or before this has outlived its hard lifetime. */
  started: string
  /** A session still `starting` at or before this never came up. */
  starting: string
}

/** The caps a reservation has to fit inside, evaluated in the statement. */
export interface ReserveTestSessionLimits {
  cutoffs: TestSessionCutoffs
  /** Project the quota applies to; resolved through the session's workflow. */
  projectId: string
  /** Unfinished sessions this user may hold, counted across every project. */
  maxConcurrentPerUser: number
  /** Unfinished sessions everyone may hold together — the container pool. */
  maxConcurrentTotal: number
  /** Sessions the project may start inside the quota window. */
  maxPerWindowPerProject: number
  quotaWindowStart: string
}

/**
 * Why a session should be stopped, or `null` while it may keep running.
 * Computed in SQL and returned as a column, so nothing above the adapter
 * parses a stored timestamp.
 */
export type TestSessionExpiry = 'idle' | 'lifetime' | 'start-timeout' | null

/**
 * A session its owner may reach, resolved in one query. Access is verified
 * through the workflow's project, never a column on the session; the
 * workflow's own columns are not read.
 */
export interface OwnedTestSession {
  session: TestSession
  expiry: TestSessionExpiry
}

/** A session the reaper should stop, with the reason to report. */
export interface ExpiringTestSession {
  session: TestSession
  expiry: TestSessionExpiry
}

/** Counts the session policy needs, both from a single query. */
export interface TestSessionUsage {
  /**
   * Sessions this user holds anywhere that may still own a container —
   * starting and running both count, including ones already past their
   * cut-offs, because an unreaped session is still billing.
   */
  activeForUser: number
  /** Unfinished sessions held by everyone — the shared container pool. */
  activeEverywhere: number
  /** Sessions created in the project since the quota window opened. */
  createdInWindow: number
}
export type WorkflowVersion = InferSelectModel<typeof workflowVersions>

export interface CreateVersionData {
  id: string
  workflowId: string
  /**
   * Omit to have the adapter assign MAX(version)+1 atomically in SQL —
   * callers that read the next number first race under concurrency and trip
   * the (workflowId, version) unique index.
   */
  version?: number
  ir: string
  /** The user who saved it; left out where there is none to name. */
  createdBy?: string
}

/** A list row with its author's name: null for rows from before authors were kept, or a removed person. */
export interface Authored {
  createdByName: string | null
}

/** A version on its list: never the graph, which a list has no use for. */
export type WorkflowVersionListItem = Pick<
  WorkflowVersion,
  'id' | 'workflowId' | 'version' | 'locked' | 'createdAt'
> &
  Authored

/** One project file write, judged where it lands. */
export interface WorkflowFileWrite {
  file: UpsertWorkflowFileData
  /**
   * `create`: only where the path is free. `put`: create or replace.
   * `replace`: only over a stored file holding that hash (`'*'`: any stored file).
   */
  mode: 'create' | 'put' | { replace: string }
  /** The project's caps, checked in the write's own statement: a file over either is not written. */
  limits: { maxFiles: number; maxTotalBytes: number }
  /** The Assistant's turn that writes: the draft it first changes is kept, to undo it. */
  keptFor?: string
}

export interface WorkflowFileRemoval {
  workflowId: string
  path: string
  expectedHash?: string
  /** The workflow settings the file stood in for, cleared with it. */
  retire?: { triggerCode?: null; dependencies?: null }
  /** As `WorkflowFileWrite.keptFor`. */
  keptFor?: string
}

/** A handler conversion's writes, stored together or not at all. */
export interface HandlerConversionWrite {
  workflowId: string
  /** The annotation file the modules replace: everything waits on it still holding this hash. */
  replaces?: { path: string; hash: string }
  files: UpsertWorkflowFileData[]
  /** The workflow's stored deploy settings the declarations were folded into, by row id. */
  configs: { id: string; config: string }[]
  /**
   * Settings to store for accounts the workflow is live on with none stored
   * (a deploy keeps its own settings only when asked), so the declarations
   * reach their next deploy too. A row stored there meanwhile is left as it is.
   */
  seeds?: { id: string; connectionId: string; provider: string; config: string }[]
}

/** A stored project file a save replaces — or, with no `file`, removes — while it still has `expectedHash`. */
export interface WorkflowFileSwap {
  path: string
  expectedHash: string
  file: UpsertWorkflowFileData | null
}

/** What a save does to the version row itself. */
export type VersionWrite =
  /**
   * A new row: at `version`, or at the workflow's next number when left out.
   * With `after`, only while that version is still the newest and holds that
   * text: the row to follow is one a save may still write over.
   */
  | {
      as: 'new'
      id: string
      ir: string
      createdBy?: string
      version?: number
      after?: Pick<WorkflowVersion, 'id' | 'ir'>
    }
  /** Over the draft `latest`, while it still holds the text read and never went out on any account. */
  | { as: 'over'; latest: WorkflowVersion; ir: string; createdBy: string }
  /** No write: `latest` already holds the text, and only what follows it catches up. */
  | { as: 'kept'; latest: Pick<WorkflowVersion, 'id' | 'ir'> }

/**
 * One save of a workflow's version with everything that follows it, stored
 * as one unit (`saveVersion`). What follows is written only while the
 * version is still the one the save means.
 */
export interface VersionSave {
  workflowId: string
  write: VersionWrite
  /** Project files created where their path is free; a stored path keeps its content. */
  seeds?: UpsertWorkflowFileData[]
  swaps?: WorkflowFileSwap[]
  /** Makes these the workflow's whole file set (a revert); with a `new` write only. */
  files?: UpsertWorkflowFileData[]
  /** Makes these the workflow's whole set of library uses; left out, the rows stay as they are. */
  uses?: { slugs: string[]; nodeItemIds: string[] }
  /**
   * Makes these (ids, or names a deployment went out as) the workflow's whole
   * set of calls to other workflows; left out, the rows stay as they are.
   */
  calls?: string[]
  /** The Assistant's turn that saves: the draft it first changes is kept, to undo it. */
  keptFor?: string
}

export interface VersionSaveOutcome {
  /** The version row as written; null when the write lost its race, and for a `kept` save. */
  version: WorkflowVersion | null
  /** How many project files the unit created, replaced or removed (a revert's clear-out aside). */
  filesWritten: number
}

/** A version as a lock or unlock answers it: its lock, without its IR. */
export type VersionLockRecord = Pick<
  WorkflowVersion,
  'id' | 'workflowId' | 'version' | 'locked' | 'createdAt'
>
export type Connection = InferSelectModel<typeof connections>

/**
 * A connection a workflow is deployed with, and the version its newest
 * successful deploy there carries: its id (null once deleted) and number.
 */
export type DeployedConnection = Connection & {
  deployedVersionId: string | null
  deployedVersionNumber: number | null
  /** The provider's name for what is live there; null on rows from before it was recorded. */
  deployedName: string | null
  /** The URL its newest successful deploy there answers at; null when it recorded none. */
  serviceUrl: string | null
  /** The settings that deploy went out with (JSON), the URL is judged against; null on old rows. */
  deploySettings: string | null
  /** The Trigger node of the version live there (JSON); null without one, or once that version is deleted. */
  deployedTrigger: string | null
  /** The workflow's project no longer uses the account: nothing may run there, so `credentials` is empty. */
  dropped?: true
}

/**
 * A connection a take down can act on, and the version its newest successful
 * deploy there carries: its number (null with no live deploy). `liveLocked`: a
 * locked version is live on its account, through it or another connection to
 * that account; `lockedVersion` is that version's number.
 */
export type TakedownTarget = Connection & {
  liveVersion: number | null
  liveLocked: boolean
  lockedVersion: number | null
}

/**
 * How a workflow delete went: done, refused by a locked live version, refused because it is still deployed
 * (its Worker would go on running with nothing left here to take it down), or already gone.
 */
export type WorkflowDeleteOutcome = 'deleted' | 'locked' | 'deployed' | 'missing'

/**
 * How a connection delete went: the row as it was deleted, `missing` when no
 * such row was there, or how many workflows are still deployed with it (it
 * was not deleted: its credentials are the only way to take them down).
 */
/** A workflow an account was deleted from anyway: recorded as down, its Worker left on the account. */
export interface LeftRunning {
  workflowId: string
  name: string
  projectId: string
  workspaceId: string | null
  version: number | null
  worker: string
}

export type ConnectionDeleteOutcome =
  /** `left`: asked to leave what ran there, each workflow recorded as down with its Worker left. */
  | { deleted: DeletedConnection; left?: LeftRunning[] }
  | 'missing'
  /** `names`: the first few still deployed, by name; `locked`: a locked version is live on the account. */
  | { stillDeployed: number; names: string[]; locked: boolean }

/** A run as its own page and the trigger's answer show it: explicit columns, no provider internals. */
export interface RunDetail {
  id: string
  workflowId: string
  versionId: string | null
  versionNumber: number | null
  connectionId: string | null
  instanceId: string
  status: string
  output: string | null
  error: string | null
  /** How it was started; null on runs from before it was kept. */
  trigger: RunTrigger | null
  /** Whether its start payload was kept (read it with getRunParams). */
  hasParams: boolean
  /** A function call's HTTP status; null for workflow runs and calls with no answer. */
  responseStatus: number | null
  /** A function call's measured time; null for workflow runs. */
  durationMs: number | null
  createdAt: string
  updatedAt: string
}

/** What started a run: a person, a key, its schedule, another workflow, or something outside (`direct`). */
export type RunTrigger = 'dashboard' | 'api' | 'schedule' | 'workflow' | 'direct'

/** A step as a run's tracker delivered it, in the columns it is stored in. */
export interface RunDeliveryStep {
  /** The id the step gets if it is new. */
  id: string
  nodeId: string | null
  stepName: string
  kind: RunStepKind
  stepIndex: number
  status: RunStepStatus
  attemptCount: number
  /** JSON of `{ name, message }`. */
  error: string | null
  startedAt: string | null
  endedAt: string | null
  waitUntil: string | null
  /** Null for none, and for one the tracker has delivered already: the stored one stays. */
  output: string | null
  outputTruncated: boolean
  /** JSON of the step's tries, oldest first. */
  attempts: string | null
  /** The tracker's revision when the step last changed. */
  rev: number
}

/** A run as its own tracker delivered it (`recordRunDelivery`). */
export interface RunDeliveryRecord {
  /** Whose deploy sent it: from the token it was signed with, never from what it says. */
  organizationId: string
  workflowId: string
  connectionId: string
  /**
   * The key of the deploy that signed it. Null for a delivery from the app's own runtime, which signs
   * nothing: no key is checked (the workflow and the account are still held to the organization), and it
   * adds no run, since that runtime's runs are recorded by whoever starts them.
   */
  key: string | null
  versionId: string
  versionNumber: number
  /** The id the run gets if the app has not heard of it. */
  id: string
  instanceId: string
  /** When it was taken (ISO). */
  at: string
  /** The tracker's own counters and times, in milliseconds. */
  generation: number
  instanceAt: number
  runRev: number
  /** The revision this delivery brings the run to, its steps included. */
  rev: number
  statusAt: number
  /** When the tracker last looked at the run, by its own clock. */
  heardAt: number
  status: string
  endedBy: 'workflow' | 'platform' | null
  startedAt: string | null
  endedAt: string | null
  output: string | null
  /** JSON of `{ name, message }`. */
  error: string | null
  steps: RunDeliveryStep[]
  /** Characters of step outputs one run may store in all: past it, an output is cut and flagged. */
  outputsLimit: number
  /** Characters of step errors and tries one run may store in all: a step past it keeps neither. */
  detailsLimit: number
  /** Steps one run may store: a step past it is not added. */
  stepsLimit: number
  /** Characters of step names one run may store in all: a step past it is not added. */
  namesLimit: number
}

/** What became of a delivery: taken (kept or already had), or why not. */
export type RunDeliveryOutcome =
  | {
      taken: true
      runId: string
      /** This delivery is what moved the run to `errored`. */
      becameErrored: boolean
    }
  /**
   * `key`: its key no longer holds, or with no key, the workflow or the account is not the organization's.
   * `gone`: its key's workflow or account no longer exists, so no delivery under that key is ever taken
   * again. `cap`: it would add one run more than its workflow may in a minute. `unrecorded`: it adds no
   * run, and its run is not recorded yet.
   */
  | { taken: false; why: 'key' | 'gone' | 'cap' | 'unrecorded' }

/** One call as its own function reported it (`recordCallReport`). */
export interface CallReportRecord {
  /** Whose deploy sent it: from the token it was signed with, never from what it says. */
  organizationId: string
  workflowId: string
  connectionId: string
  /** The key of the deploy that signed it. */
  key: string
  versionId: string
  versionNumber: number
  /**
   * When it was taken (ISO). The run is recorded as of then, as a run started outside the app is recorded
   * when the app first hears of it: the minute a function's room is counted over is by this clock, never
   * by one the report brings.
   */
  at: string
  /** The run it is recorded as, if there is none under that instance id. */
  run: {
    id: string
    instanceId: string
    trigger: Extract<RunTrigger, 'schedule' | 'workflow' | 'direct'>
    params: string | null
    contentType: string | null
    status: string
    output: string | null
    error: string | null
    responseStatus: number | null
    /** How long it took by the function's own clock; null where that clock counted nothing. */
    durationMs: number | null
    /** When the function says the call began and ended (ISO). */
    startedAt: string
    endedAt: string
  }
}

/**
 * What became of a call report. `added`: it is the run's record; not when the report was sent twice.
 * `key`, `gone`, `cap`: as a delivery's.
 */
export type CallReportOutcome =
  { taken: true; runId: string; added: boolean } | { taken: false; why: 'key' | 'gone' | 'cap' }

/** A run to record: a workflow run as it starts, or a function call once it has answered. */
export interface CreateRunData {
  id: string
  workflowId: string
  versionId: string | null
  /** The version's number, kept on the run once the version is deleted. */
  versionNumber: number | null
  connectionId: string
  instanceId: string
  /** The name the provider started it under. */
  deployedName?: string | null
  /** How it was started. */
  trigger?: RunTrigger | null
  /** The payload it was started with, as JSON text (a call's body as sent). */
  params?: string | null
  /** A call's body type as sent; null (JSON) for workflow runs and dashboard calls. */
  contentType?: string | null
  status: string
  /** A finished call's reply / why it failed; runs get theirs from sync. */
  output?: string | null
  error?: string | null
  /** A call's HTTP status (null when no answer came) and its measured time. */
  responseStatus?: number | null
  durationMs?: number | null
  /** When it started and last changed; now when left out. */
  createdAt?: string
  updatedAt?: string
}

/** What of a run moves while its page is open. */
export type RunStateRow = Pick<RunDetail, 'status' | 'output' | 'error' | 'updatedAt'>

/** A step as a run's page lists it. */
export type RunStepShown = Pick<
  RunStepListRow,
  | 'id'
  | 'nodeId'
  | 'stepName'
  | 'kind'
  | 'stepIndex'
  | 'status'
  | 'attemptCount'
  | 'error'
  | 'startedAt'
  | 'endedAt'
>

/** What moves on a run's page, read together: its record and its stored steps. */
export interface RunStateWithSteps {
  record: RunStateRow
  /** Null when the read named the state an earlier read answered and nothing has been delivered since. */
  steps: RunStepShown[] | null
  /** The state the steps are at: give it to the next read to be sent them only once they have moved. */
  stepsAt: RunStepsMark
}

/** Which tracker's steps a run holds, and the revision they are at: another of either is another list. */
export interface RunStepsMark {
  generation: number
  rev: number
}

/** A run as its page opens on it, with the account it went out on. */
export interface RunPageRow extends Omit<RunDetail, 'workflowId' | 'versionId'> {
  /**
   * The account, while it is one of the project's or the workflow is still
   * live on it. Its account id's last characters only while it is one of the
   * project's.
   */
  account: { name: string; accountSuffix: string | null } | null
  /** What the run's account runs of it now has HTTP off on its Trigger node: nothing answers a request there. */
  httpOff: boolean
  /** What the run's account runs of it now has no URL to call it at. */
  noUrl: boolean
}

/**
 * What pausing, resuming or terminating a run needs, read together: the run,
 * the name the provider knows its workflow by, and its account — only when
 * that account is the organization's (null `connection` otherwise).
 */
export interface RunControlTarget {
  runId: string
  status: string
  instanceId: string
  /** The run's account, as the run recorded it; null when it has none. */
  connectionId: string | null
  /** The run's own record, else its deploy's; null on rows from before either was kept. */
  deployedName: string | null
  /**
   * What the run's account runs of the workflow now: its newest successful deploy there. Every part is
   * null when there is none, or the account isn't the organization's.
   */
  live: {
    /** Null also once the version itself is deleted. */
    versionId: string | null
    versionNumber: number | null
    serviceUrl: string | null
    /** That deploy's settings snapshot, as stored. */
    settings: string | null
  }
  /** The workflow's report key on that account; null where `live` is. */
  reportKey: string | null
  /** Credentials decrypted; null when the run has no account, it isn't the organization's, or it is `dropped`. */
  connection: Connection | null
  /** The workflow's project no longer uses the run's account: nothing may act on it there. */
  dropped?: true
}

/**
 * What asking a run's tracker to deliver now needs, read together: where the run's account runs the workflow
 * and the key its call is signed with, both only when that account is the organization's. No credentials.
 */
export interface RunTrackerTarget extends Pick<
  RunControlTarget,
  'status' | 'instanceId' | 'connectionId' | 'live' | 'reportKey'
> {
  /** The account's provider; null when the run has no account, or it isn't the organization's. */
  provider: string | null
}

/** Where a workflow is live on one account: its provider and the URL it answers at. */
export interface LiveService {
  /** The account it is live on. */
  connectionId: string
  provider: string
  /** Null when the deploy gave no URL. */
  serviceUrl: string | null
  /** The settings that deploy went out with (JSON), the URL is judged against; null on old rows. */
  deploySettings: string | null
  /** The version live there: its id (null once deleted) and number. */
  versionId: string | null
  versionNumber: number | null
  /** The Trigger node of the version live there (JSON), the way calls reach it; null without one. */
  liveTrigger: string | null
  /** The function's project no longer uses the account: nothing may be called there, so `serviceUrl` is null. */
  dropped?: true
}

/** An installed node as a registry is built from it: its bundle (JSON text), which names the node. */
export interface InstalledNodeBundle {
  bundle: string
}

/** How many of an organization's workflows use an installed node in their current version. */
export interface NodeUsage {
  nodeId: string
  /** The installed version. */
  version: string
  /** The installed bundle's own name, category and description (null when it carries none). */
  name: string | null
  category: string | null
  description: string | null
  usage: number
}

/** A token check as stored on a connection. */
export interface ConnectionTokenCheck {
  status: 'active' | 'invalid' | 'unchecked'
  expiresAt: string | null
  checkedAt: string | null
}

/**
 * What is not secret about a connection's credentials: stored beside them by
 * every write of them, so nothing that lists accounts reads or decrypts the
 * credentials to show it. Worked out by the caller, which knows the provider.
 */
export interface ConnectionFacts {
  /** The account id's last characters; null when the credentials name none. */
  accountSuffix: string | null
  /**
   * The whole account id; null when the credentials name none. Not secret: it tells accounts apart.
   * Left out, the maintenance pass reads it from the credentials later.
   */
  accountId?: string | null
  /** An OAuth grant renews itself; an API token is pasted and expires on its own. */
  authKind: 'api-token' | 'oauth'
  /** Whether the provider reads the credentials as able to deploy at all. */
  canDeploy: boolean
}

/** The facts a list shows: the whole account id stays with the rules that compare accounts. */
export type ListedConnectionFacts = Omit<ConnectionFacts, 'accountId'>

/**
 * Called after a connection is read and its credentials decrypted, so a
 * short-lived credential (an OAuth access token) can be renewed before the
 * caller uses it. Null means nothing changed; otherwise the new credentials
 * are persisted by the adapter, with their facts, and used for this read.
 */
export interface ConnectionRefresh {
  (
    connection: Connection,
  ): Promise<{ credentials: string; facts: ConnectionFacts; token?: ConnectionTokenCheck } | null>
}

/** A new connection: what it is, and which projects it serves (every one unless narrowed). */
export interface ConnectionWrite {
  organizationId: string
  provider: string
  name: string
  /** Plain JSON; encrypted on the way in. */
  credentials: string
  /** Every route gives them; a row made without (a fixture's) lists as a pasted token with no account named. */
  facts?: ConnectionFacts
  /** Default true: serves every project, including ones created later. */
  allProjects?: boolean
  /** The organization's projects it serves when `allProjects` is false. */
  projectIds?: string[]
  token?: ConnectionTokenCheck
  /** Who reads the row the write answers with (see `ConnectionListOptions.visibleTo`). */
  visibleTo?: ConnectionListOptions['visibleTo']
}

/** A change to a connection: what is given changes; a project list replaces the old one. */
/** Where a connection sits, without its credentials: what an ownership check reads. */
export interface ConnectionPlace {
  id: string
  provider: string
  name: string
  /** The project that owns it; null for one of the organization's. */
  projectId: string | null
  /** When it was last written: what a write that read it earlier compares with. */
  updatedAt: string
}

/**
 * A connection that was just deleted, credentials decrypted: what the route
 * needs to withdraw its grant at the provider. Never part of a response.
 */
export interface DeletedConnection {
  id: string
  provider: string
  name: string
  credentials: string
}

/**
 * New credentials always come with their facts: a write of one without the
 * other would leave the lists showing the account the old credentials named.
 */
export type ConnectionSecretChange =
  { credentials: string; facts: ConnectionFacts } | { credentials?: undefined; facts?: undefined }

export type ConnectionUpdate = ConnectionUpdateFields & ConnectionSecretChange

export interface ConnectionUpdateFields {
  organizationId: string
  /** Leaves a connection of any of these providers as it is: the write finds no row. */
  exceptProviders?: readonly string[]
  /** Only when the connection is this project's own: a project admin replacing its token. */
  ownedBy?: string
  name?: string
  allProjects?: boolean
  projectIds?: string[]
  token?: ConnectionTokenCheck
  visibleTo?: ConnectionListOptions['visibleTo']
  /** Only update the row still at this `updatedAt`: a refresh must not clobber a reconnect. */
  expectedUpdatedAt?: string
  /**
   * Group-key prefixes of the organization's notifications the change makes
   * stale (a replaced token's warnings): deleted in the update's own unit,
   * and only when the update lands.
   */
  clearNotices?: string[]
  /**
   * Only while no workflow is still deployed with the connection: for credentials that name another
   * account, where a takedown would look for the Worker afterwards and not find it.
   */
  unlessDeployed?: boolean
}

export interface ConnectionListOptions {
  cursor?: string | null
  limit?: number
  /** Only this connection: the row a write just made, in the list's shape. */
  id?: string
  /** Only connections serving this project of the organization, by id or slug. */
  project?: { id: string } | { slug: string }
  /** Who reads the project names: a person sees the projects they can open, a project-level key its own. */
  visibleTo?: 'all' | { userId: string } | { projectId: string } | { projectIds: string[] }
}

/** One of the organization's own accounts; its credentials are not read. */
export interface ConnectionAccountRow extends ListedConnectionFacts {
  id: string
  provider: string
  name: string
  tokenStatus: string
  /** The cursor's timestamp. */
  createdAt: string
}

/**
 * A connection as its list and its writes answer it: its facts and never its
 * credentials, and no organization or creator id, which no reader of the row uses.
 */
export interface ConnectionListRow
  extends
    ListedConnectionFacts,
    Pick<
      Connection,
      | 'id'
      | 'provider'
      | 'name'
      | 'tokenStatus'
      | 'tokenExpiresAt'
      | 'tokenCheckedAt'
      | 'createdAt'
      | 'updatedAt'
    > {
  createdByName: string | null
  allProjects: boolean
  projects: { id: string; name: string; slug: string }[]
  hiddenProjects: number
  deployments: { count: number; lastAt: string | null }
}

/** An account as a deploy of one workflow reads it, in one statement. */
export interface DeployConnection {
  connection: Connection
  /** Whether it is one of the project's accounts (added or owned, and still serving it). */
  covered: boolean
  /** The version of the workflow live on it is locked: nothing replaces it there. */
  liveLocked: boolean
  /** The workflow's settings saved for it, as stored; null with none. */
  storedConfig: string | null
}

/** Deploy's settings lookup for one account: no credentials, the stored config as saved. */
export interface DeployConfigLookup {
  provider: string
  /** The account's name, for the record of a settings change. */
  name: string
  /** Whether it is one of the project's accounts (added or owned, and still serving it). */
  covered: boolean
  /** The workflow's stored deployment config on this account (JSON text), if any. */
  config: string | null
  /** The workflow's legacy `deployConfig` (JSON text), what it deploys with when nothing is stored. */
  legacy: string | null
}

/** One of a project's accounts as its Connections page lists it; its credentials are not read. */
export interface ProjectConnectionRow extends ListedConnectionFacts {
  id: string
  provider: string
  name: string
  createdByName: string | null
  scope: 'shared' | 'project'
  tokenStatus: string
  tokenExpiresAt: string | null
  isDefault: boolean
  available: boolean
  deployments: { count: number; lastAt: string | null }
  deployedFrom: string[]
  addedAt: string
}

export interface ProjectWorkspaceConnectionRow {
  workspaceId: string
  name: string
  connectionId: string | null
  connectionName: string | null
  source: 'override' | 'default' | 'none'
  lastDeployAt: string | null
}

export interface ProjectConnectionsRows {
  connections: ProjectConnectionRow[]
  workspaces: ProjectWorkspaceConnectionRow[]
}

/** A project's default and one workspace's account, for Settings; no credentials are read. */
export interface ProjectConnectionSummaryRow {
  /** Null with none, and when a workspace was asked for (its row doesn't show the default). */
  default: { id: string; name: string; accountSuffix: string | null } | null
  /** Null when no workspace was asked for, or the reader can't open the one asked for. */
  workspace: Pick<
    ProjectWorkspaceConnectionRow,
    'connectionId' | 'connectionName' | 'source'
  > | null
}

/** An organization account as a project's Add connection lists it; its credentials are not read. */
export interface AvailableConnectionRow {
  id: string
  provider: string
  name: string
  accountSuffix: string | null
  tokenStatus: string
  tokenExpiresAt: string | null
  state: 'added' | 'available' | 'restricted'
  restrictedTo: string[]
}

/** An account Deploy offers; `chosen` marks the workspace's, else the project's, default. */
export interface DeployTargetRow extends ListedConnectionFacts {
  id: string
  provider: string
  name: string
  scope: 'shared' | 'project'
  tokenStatus: string
  tokenExpiresAt: string | null
  chosen: boolean
}

/** A new account connected from a project: always its own (accounts for the whole org are added on the org's page). */
export interface ProjectConnectionCreate {
  id: string
  projectId: string
  organizationId: string
  createdBy: string
  provider: string
  name: string
  /** Plain JSON; encrypted on the way in. */
  credentials: string
  /** As `ConnectionWrite.facts`. */
  facts?: ConnectionFacts
  token?: ConnectionTokenCheck
  makeDefault: boolean
  /**
   * Also points this workspace of the project at the new account, in the
   * same unit: when the workspace isn't the project's, nothing is written.
   */
  forWorkspace?: { workspaceId: string; setBy: string }
}

export interface ProjectConnectionRemoval {
  name: string
  owned: boolean
  wasDefault: boolean
  /** Workspaces that deployed to it and now follow the project default. */
  workspacesCleared: number
  /**
   * An owned account workflows are still deployed with is kept: their names.
   * Empty when it was removed.
   */
  blockedBy: string[]
  /** As `blockedBy`, workflows in other projects (moved since): counted, never named. */
  blockedElsewhere: number
  /** Kept because its provider is one the caller named as not removable. */
  fixed: boolean
  /** The owned account's row as the removal deleted it; absent when nothing was deleted. Never sent. */
  deleted?: DeletedConnection
}

/** What a workspace's account change found: null fields name what refused it. */
export interface WorkspaceConnectionChange {
  /** Null: the workspace isn't the project's. */
  workspaceName: string | null
  /** Null when clearing, or when the account isn't one of the project's. */
  connectionName: string | null
  changed: boolean
}

export interface ExpiringConnectionsCheck {
  /** Each row's id is `<idPrefix>_<connection id>_<user id>_<expiry>_<7d|1d>`. */
  idPrefix: string
  event: string
  kind: NotificationKindValue
  needsAction: boolean
  now: string
  warnBefore: string
  lastWarnBefore: string
}
/** A run, without whether its workflow reported it (the adapter's own). */
/** What a run's own tracker keeps count with: written by its deliveries, read by none of the app's pages. */
type TrackerColumns =
  | 'generation'
  | 'instanceAt'
  | 'runRev'
  | 'stepsRev'
  | 'stepsSaid'
  | 'stepNamesSaid'
  | 'stepOutputsSaid'
  | 'stepDetailsSaid'
  | 'statusAt'
  | 'controlAt'
  | 'heardAt'
  | 'startedAt'
  | 'endedAt'
  | 'endedBy'

export type WorkflowRun = Omit<InferSelectModel<typeof workflowRuns>, TrackerColumns>
export type WorkflowRunStep = InferSelectModel<typeof workflowRunSteps>

/** Provider step record kinds persisted per run ('do' covers plain steps). */
/** `inline`: code of the run's body that is not a step (an inline node); it runs again on every replay. */
export type RunStepKind = 'do' | 'sleep' | 'waitForEvent' | 'rollback' | 'inline' | 'block'

export type RunStepStatus = 'running' | 'waiting' | 'complete' | 'errored'

/**
 * A step as the run's list shows it: no output or attempts (those are read one step at a time), and none of
 * what only its run's tracker keeps count with.
 */
export type RunStepListRow = Omit<
  WorkflowRunStep,
  'output' | 'outputTruncated' | 'attempts' | 'waitUntil' | 'rev'
>

/** One step's output and tries, read when it is selected. */
export interface RunStepExtras {
  /** JSON text, or null when nothing was returned (or not yet). */
  output: string | null
  outputTruncated: boolean
  /** JSON text of `[{ start, end, error }]`, oldest first; null when none was reported. */
  attempts: string | null
}

/** Where a workflow lives, for the Inbox when a run fails. Null parts where none is set. */
export interface WorkflowPlace {
  organizationId: string | null
  orgSlug: string | null
  projectId: string | null
  projectSlug: string | null
  projectName: string | null
  workspaceId: string | null
  workspaceSlug: string | null
  workspaceName: string | null
}
/** A workflow's name and place, for telling of a failure (`getWorkflowFailurePlace`). */
export interface FailurePlace {
  workflowName: string
  place: WorkflowPlace
}
/**
 * How a recorded run came out, with what telling of its failure takes (`getRunOutcome`). `workflowKind` is
 * 'script' for a function, whose runs are calls recorded with their answer.
 */
export type RunOutcome = FailurePlace & {
  status: string
  error: string | null
  workflowKind: string
}
/** A failed run's workflow and place, and the step it stopped at (`getRunFailure`). */
export type RunFailure = FailurePlace & { step: string | null }

export type Deployment = InferSelectModel<typeof deployments>
/** The workflow's latest version and whether it ever went out (`getLatestVersionForSave`). */
export interface LatestVersionForSave {
  version: WorkflowVersion
  /** Deployed on some account, live there, since taken down or on its way out: a save never overwrites it. */
  everDeployed: boolean
}

/** What the offer to switch names in code reads (`getNameSwitchRead`). */
export interface NameSwitchRead {
  /** The latest version's number and stored document. */
  version: number
  ir: string
  /** Someone chose to keep the older names: the offer is not made again. */
  kept: boolean
}

/** A version a revert brings back, and how many nodes the latest version holds (`getVersionForRevert`). */
export interface VersionForRevert {
  version: WorkflowVersion
  latestNodes: number
}

/** What decides whether a version may be deleted (`getVersionDeleteCheck`). */
export interface VersionDeleteCheck {
  version: number
  locked: boolean
  /** How many of the workflow's versions are newer than this one. */
  newerVersions: number
  isCurrent: boolean
  /** It is live on one of the workflow's accounts (that account's newest successful deploy), or on its way out in a deploy still running. */
  isLive: boolean
}

/**
 * What is live on one account a workflow was deployed with: that account's
 * newest successful deployment (`listLiveDeployments`).
 */
export interface LiveDeploymentRow {
  /** The account (connection). */
  id: string
  name: string
  deploymentId: string
  /**
   * The worker's URL there, and its account's provider: the server judges with them whether a
   * call can be made (the API sends a page only `callable`, never the URL).
   */
  serviceUrl: string | null
  provider: string
  /** Null once the version is deleted; `version` still says which it was. */
  versionId: string | null
  version: number | null
  versionLocked: boolean
  deployedAt: string
  deployedByName: string | null
}

/** A deployment on a list: what the list shows, never its config snapshot or its people's ids. */
export type DeploymentListItem = Pick<
  Deployment,
  | 'id'
  | 'workflowId'
  | 'versionId'
  | 'connectionId'
  | 'serviceName'
  | 'status'
  | 'error'
  | 'createdAt'
  | 'startedAt'
  | 'takenDownAt'
> &
  Authored & {
    /** The deployed version's number (kept after the version is deleted) and its lock (null then). */
    version: number | null
    versionLocked: number | null
    /** Its account's name; null once the account is deleted. */
    connectionName: string | null
    /** Who cancelled it; null unless it was cancelled (or once they're removed). */
    cancelledByName: string | null
  }

/** The workflow's running deploy, as the deploy page shows it (`readDeploymentInFlight`). */
export interface DeploymentInFlightRow {
  deploymentId: string
  status: string
  /** The version being deployed; kept on the row once the version is deleted. */
  version: number | null
  /** The account it deploys to; null once the account is deleted. */
  accountName: string | null
  /** Who started it; null once they're removed. */
  startedByName: string | null
  startedAt: string | null
}
export type ApiKey = InferSelectModel<typeof apiKeys>

/** One project a project-level key reaches, with whether that slice has been revoked. */
export interface ApiKeyProjectScope {
  projectId: string
  projectName: string | null
  projectSlug: string | null
  revokedAt: string | null
}

/** One workspace a workspace-level key reaches, with whether that slice has been revoked. */
export interface ApiKeyWorkspaceScope {
  workspace: WorkspaceChip
  revokedAt: string | null
}

/** A key or agent app of someone who left, ended with their membership. */
export interface EndedKey {
  id: string
  name: string
  /** `oauth` for an agent app's grant. */
  source: 'key' | 'oauth'
  keyHash: string
  /** The key's home place, where its revoke is logged; null above it. */
  projectId: string | null
  workspaceId: string | null
}

/** Someone a removal took out of an organization, as its audit row names them and it. */
export interface RemovedMember {
  /** Their name, or their email when the name is blank. */
  personName: string | null
  organizationName: string | null
  /** Their keys and agent apps in the organization, revoked by the same removal. */
  endedKeys: EndedKey[]
}

/**
 * A key as its pages show it: never its hash, its organization, the key that
 * minted it or who did.
 */
export type ApiKeyRecord = Pick<
  ApiKey,
  | 'id'
  | 'level'
  | 'name'
  | 'keyPrefix'
  | 'keySuffix'
  | 'permissions'
  | 'expiresAt'
  | 'lastUsedAt'
  | 'revokedAt'
  | 'createdAt'
>

/** A revoke's answer: the record, the hash a cache forgets it by, and whose and what kind it was. */
export type RevokedApiKey = ApiKeyRecord & Pick<ApiKey, 'keyHash' | 'createdBy' | 'source'>

/** A key read before it is changed: the write lands only while the key still reads so. */
export type HeldApiKey = Pick<
  ApiKey,
  | 'id'
  | 'level'
  | 'name'
  | 'keyHash'
  | 'keyPrefix'
  | 'keySuffix'
  | 'permissions'
  | 'expiresAt'
  | 'createdBy'
> & {
  organizationId: string
  /** Null once the person is gone. */
  createdByName: string | null
  /** Whether the person it acts for opens every place it still reaches. */
  opens: boolean
  /** Whether a place it still reaches moved to another organization: such a key can't be changed. */
  strayed: boolean
}

/** What editing a key writes: its grid, as `CreateApiKeyData` carries it, and its expiry. */
export type KeyEdit = Pick<ApiKey, 'permissions' | 'scopes' | 'expiresAt'>

/** What regenerating a key writes: the new secret's marks, its expiry, and who holds it now. */
export type KeyReplacement = Pick<
  ApiKey,
  'keyHash' | 'keyPrefix' | 'keySuffix' | 'expiresAt' | 'createdBy'
>

/**
 * An access key as request-time auth reads it: what a request is judged by (its
 * organization is always set now; the hash is the caller's own, and is not
 * read back), whether its creator is still a member of that
 * organization, whether the key that minted it is still live, and the key's
 * LIVE scope set — the project or workspace ids it still reaches. The
 * addressed place is matched against that set; the creator's standing on the
 * place is resolved per-request by the scope middleware, so no per-scope
 * grant travels on this shape.
 */
export type ApiKeyAuth = Pick<
  ApiKey,
  | 'id'
  | 'name'
  | 'keyPrefix'
  | 'keySuffix'
  | 'level'
  | 'permissions'
  | 'expiresAt'
  | 'lastUsedAt'
  | 'organizationId'
  | 'createdBy'
  | 'parentKeyId'
> & {
  /** `oauth`: an agent app's grant, reached by its id from an access token, never by a secret. */
  source: 'key' | 'oauth'
  createdByIsMember: boolean
  /** The creator's role in the key's organization: a key acts with the standing of whoever minted it. */
  createdByRole: string | null
  parentKeyLive: boolean
  /** Live (unrevoked) project ids a project-level key reaches; empty for the other levels. */
  projectScopes: string[]
  /** Live (unrevoked) workspace ids a workspace-level key reaches; empty for the other levels. */
  workspaceScopes: string[]
  /** A workspace-level key's owning project (its workspaces are all of one); null otherwise. */
  keyProjectId: string | null
}

/**
 * A listed key: who minted it and the full scope set it carries — each
 * project or workspace with its own revoked state, so a page can show which
 * slices are live and offer to revoke the ones it owns.
 */
export type ApiKeyListItem = ApiKeyRecord & {
  createdByName: string | null
  /** The project scope set (project-level keys); empty for the other levels. */
  projects: ApiKeyProjectScope[]
  /** The workspace scope set (workspace-level keys); empty for the other levels. */
  workspaces: ApiKeyWorkspaceScope[]
}

/**
 * What a key is minted as: its level, the scope SET it reaches, and the grid
 * it carries. A multi-scope key is a set of >1; a single scope is a set of
 * one — the same code path. Every key carries its organization (the binding).
 */
/** The access an agent app already holds from one person: what the consent page says it replaces. */
/** A workflow's newest version: its graph as stored text, and which version it is. */
export interface LatestGraph {
  id: string
  version: number
  ir: string
  createdAt: string
}

/** A project or workspace a key reaches, by name. */
export interface KeyPlace {
  kind: 'project' | 'workspace'
  id: string
  name: string
  slug: string
  /** The project it is in: its own id for a project. */
  projectId: string | null
}

/**
 * What a key reaches, as rows a client can turn into folders: its
 * organization first, then each project and workspace among its scope.
 */
export interface KeyReachRow {
  kind: 'organization' | 'project' | 'workspace'
  id: string
  name: string
  slug: string
  /** The project a workspace is in, and a project's own; null for the organization. */
  projectId: string | null
  projectSlug: string | null
}

/** A grant approved on the consent page, waiting for its app's first token. */
export interface PendingOAuthGrant {
  id: string
  /** The app it was approved for. */
  clientId: string
}

export interface LiveOAuthGrant {
  level: 'organization' | 'project' | 'workspace'
  permissions: string
  expiresAt: string | null
  /** The project or workspace it reaches; null for the whole organization. */
  placeId: string | null
  placeName: string | null
  /** Every project a project grant reaches, by name; empty at the other levels. */
  projects: { id: string; name: string }[]
}

export type CreateApiKeyData = {
  id: string
  createdBy: string
  name: string
  keyHash: string
  keyPrefix: string
  /** The secret's last four characters, for the "ask_p1…a71d" display. */
  keySuffix?: string | null
  /** The grid as JSON, from @awaitstep/ir's catalog for the level. */
  permissions: string
  /** The coarse scopes the grid amounts to, for the column older keys were checked by. */
  scopes: string
  expiresAt?: string | null
  parentKeyId?: string | null
  /** A grant an agent app got through OAuth: the client, and the session approving it. */
  oauth?: { clientId: string; sessionId: string }
} & (
  | { level: 'organization'; organizationId: string }
  | { level: 'project'; organizationId: string; projectIds: string[] }
  | { level: 'workspace'; organizationId: string; projectId: string; workspaceIds: string[] }
)

/** The whole-key kill-switch: the owner revokes every scope at once, from the key's home level. */
export type ApiKeyTarget =
  | { level: 'organization'; organizationId: string }
  | { level: 'project'; projectId: string }
  | { level: 'workspace'; workspaceId: string }

/** One consumer revoking its own slice of a shared key: the key and the single place. */
export type ApiKeyScopeTarget =
  | { level: 'project'; keyId: string; projectId: string }
  | { level: 'workspace'; keyId: string; workspaceId: string }

/** The "Workspace keys" card on a project's keys page: live keys reaching each workspace. */
export interface WorkspaceKeyCount {
  workspace: WorkspaceChip
  count: number
}

/** A keys page split into the keys that live here and the ones reaching in from elsewhere. */
export interface ApiKeyScopedRows {
  own: ApiKeyListItem[]
  reaching: ApiKeyListItem[]
}
export type EnvVar = InferSelectModel<typeof envVars>

// Variables at three levels (B4). A row's level is read off its columns:
// `workspaceId` → workspace, `projectId` → project, else the organization.

export type VariableLevel = 'organization' | 'project' | 'workspace'

/** Where a variable is set or addressed: the level and the ids a statement pins to. */
export type VariablePlace =
  | { level: 'organization'; organizationId: string }
  | { level: 'project'; organizationId: string; projectId: string }
  | { level: 'workspace'; organizationId: string; projectId: string; workspaceId: string }

/** A workspace (on a project's variable) or a project (on an organization's) a variable can reach. */
export interface VariableReachPlace {
  id: string
  slug: string
  name: string
}

/**
 * Where a project's or an organization's variable applies: every workspace
 * (project) or project (organization), or only the listed ones. `blocked`
 * holds the ids of places that set their own value of the name, which the
 * variable can never reach or be extended to.
 */
export interface VariableReach {
  all: boolean
  places: VariableReachPlace[]
  blocked: string[]
}

/** What a write asks for: every place, or exactly these (never fewer than before). */
export type VariableReachInput = { all: true } | { all: false; ids: string[] }

/** An org-wide variable with how many projects (the viewer can open) set their own value. */
/**
 * A variable as every read and write answers it: a secret's value is never
 * read from the database (null). Only a deploy's resolution reads the values.
 */
export type ShownEnvVar = Omit<EnvVar, 'value'> & { value: string | null }

export type OrgEnvVar = ShownEnvVar & { overriddenIn: number; reach: VariableReach }

/** The place a resolved value comes from; `name` is null in a schema without the org table. */
export interface VariableSource {
  level: VariableLevel
  id: string
  name: string | null
}

/** Project settings → Variables: each name once, the project's value over the org's. */
export type ResolvedProjectVariable = ShownEnvVar & {
  level: 'organization' | 'project'
  setAt: VariableSource
  /** The workspaces the viewer can open that set their own value. */
  overriddenIn: WorkspaceChip[]
  /** Where the project's own variable applies; null on an inherited organization one. */
  reach: VariableReach | null
}

/** Workspace settings → Variables: each name once, the closest level winning. */
export type ResolvedWorkspaceVariable = ShownEnvVar & {
  level: VariableLevel
  source: VariableSource
  /** The level whose value this one replaces, when it replaces one. */
  overrides: 'project' | 'organization' | null
}
export type Project = InferSelectModel<typeof projects>
export type Workspace = InferSelectModel<typeof workspaces>
export type InstalledNode = InferSelectModel<typeof installedNodes>
/** An install as its list and its writes answer it: never the bundle, which the node reads fetch. */
export type InstalledNodeRow = Omit<InstalledNode, 'bundle' | 'organizationId'>
/** A test session's database for one binding, as it is saved. */
export interface TestDatabaseWrite {
  workflowId: string
  /** The binding's name in the workflow. */
  binding: string
  /** The connection string, in the clear: the adapter encrypts it. */
  connection: string
  updatedBy: string | null
}

export type DeploymentConfig = InferSelectModel<typeof deploymentConfigs>

// Dashboard scope (B1): what `/{org}/{project}/{workspace}` names, with the
// counts and lists each level's record shows, read in one statement.

export interface ScopeSlugs {
  org: string
  project?: string
  workspace?: string
}

/** A project named by id, or by its organization's slug and its own. */
export type ProjectRef = { id: string } | { org: string; slug: string }

/** A workspace named by id, or by the three slugs of its URL. */
export type WorkspaceRef = { id: string } | { org: string; project: string; workspace: string }

/** A workspace within a project the caller already holds: by id or by slug. */
export type WorkspaceInProjectRef = { id: string } | { slug: string }

/** A workspace as a workspace key names it by slug: the one with that slug among the key's own. */
export interface KeyWorkspaceRef {
  slug: string
  among: readonly string[]
}

/** What a project key holds a read to: its own projects, and the slug it named beside an id. */
export interface KeyProjectHold {
  projectIds: readonly string[]
  slug?: string
}

export interface OrgMemberSummary {
  id: string
  name: string
  email: string
  image: string | null
  role: string
}

export interface OrgOverview {
  id: string
  slug: string
  name: string
  logo: string | null
  createdAt: string
  /** The caller's role in it. */
  viewerRole: string
  /** Projects the caller can open. */
  projectCount: number
  memberCount: number
}

/** The caller's own grants as an org card names them: the first two, then how many more. */
export interface OrgGrants {
  /** Single workspaces first, then project-wide roles, each oldest first. */
  first: { name: string; role: string; kind: 'workspace' | 'project' }[]
  more: number
}

/** An organization on the caller's list: its overview plus their grants and its health. */
export interface OrgListing extends OrgOverview {
  grants: OrgGrants
  /** Over the workspaces the caller can open: failing workflows and the last run. */
  health: { failing: number; lastRunAt: string | null }
}

export interface WorkspaceChip {
  id: string
  slug: string
  name: string
  colour: string
}

export interface ProjectHealth {
  workflows: number
  /** Workflows whose latest deployment succeeded. */
  deployed: number
  /** Workflows and functions whose latest run failed. */
  failing: number
  lastRunAt: string | null
}

export interface ProjectOverview extends Project {
  /** Oldest first: the workspaces the viewer can open. */
  workspaces: WorkspaceChip[]
  /** Over the workspaces the viewer can open: a hidden one adds nothing. */
  health: ProjectHealth
  lockedByName: string | null
  /** Its workspaces locked on their own, by name, oldest first (seen or not). */
  lockedWorkspaces: string[]
  /** Who can open a workspace the viewer can open, with their org role. */
  members: OrgMemberSummary[]
  /** The viewer's own rows here. */
  viewer: GrantRows
}

/** A project on an organization's list: the people are the project's own pages' to read. */
export type ProjectListItem = Omit<ProjectOverview, 'members'>

/**
 * A project's or workspace's deletion lock as a write left it: all null when
 * off. `changed` is false when the lock was already in the asked-for state,
 * so the audit log records real changes only.
 */
export interface LockRow {
  lockedBy: string | null
  lockedAt: string | null
  lockedByName: string | null
  changed: boolean
}

/**
 * A workflow's share to its project as a write left it; the sharer's name
 * while they are in the org. `changed` as on `LockRow`.
 */
export interface SharingRow {
  sharedBy: string | null
  sharedAt: string | null
  sharedByName: string | null
  changed: boolean
}

/**
 * A workflow or function shared to its project, as anyone in the project
 * lists it: what it is and where it lives, never its code. `viewerRole` is
 * the viewer's role in the owning workspace, null when they cannot open it.
 */
export interface SharedWorkflowRow {
  id: string
  name: string
  kind: 'workflow' | 'script'
  deployedVersion: number | null
  sharedAt: string
  sharedBy: string
  sharedByName: string | null
  from: { id: string; slug: string; name: string; colour: string }
  viewerRole: WorkspaceGrant | null
}

/** Which shared items a list reads: the project's, optionally leaving out one workspace's own. */
export interface SharedWorkflowFilter {
  projectId: string
  organizationId: string
  viewer: string
  /** "Shared with Sales": every workspace's but this one's. */
  exceptWorkspaceId?: string
  kind?: 'workflow' | 'script'
}

/** One audit-log row as the API writes it: the words already rendered, the facts as JSON. */
export interface AuditEventInsert {
  id: string
  organizationId: string
  projectId: string | null
  workspaceId: string | null
  level: 'organization' | 'project' | 'workspace'
  kind: 'danger' | 'key' | 'access' | 'deploy' | 'auth' | 'lock'
  event: string
  actorType: 'user' | 'key'
  actorId: string
  actorName: string
  /** The person's address when they acted; null for a key. */
  actorEmail: string | null
  action: string
  target: string
  detail: string
  meta: string
  ip: string | null
  createdAt: string
}

/**
 * An event about the person themselves — a sign-in, a session signed out —
 * written once in each organization they are in.
 */
export interface PersonAuditInsert {
  /** Makes each row's id: `<idPrefix>_<organization id>`. */
  idPrefix: string
  userId: string
  event: string
  /** Defaults to `auth`. */
  kind?: string
  action: string
  /** The row's target; each organization's own name when omitted. */
  target?: string
  detail: string
  /** The facts as JSON; `{}` when omitted. */
  meta?: string
  ip: string | null
  createdAt: string
}

/** Which of the rows written an organization may want to be told of. */
export interface AuditAlertOptions {
  /** Before a row's kind, the alert it is chosen by: `audit.` for `audit.key`. */
  alertPrefix: string
  /** Also rows no channel of its organization's is chosen for: channels shared by all may take them. */
  every?: boolean
}

/** A row just written that its organization has a switched-on channel for, or any with `every`. */
export interface AuditAlertRow {
  id: string
  organizationId: string
  kind: string
  event: string
  actorType: 'user' | 'key'
  actorName: string
  action: string
  target: string
  meta: string
  organizationSlug: string
  /** Where it happened, while that is still there. */
  projectName: string | null
  workspaceName: string | null
}

/** An audit-log row as the log lists it, its scope named from what exists now. */
export interface AuditEventRow {
  id: string
  at: string
  kind: AuditEventInsert['kind']
  event: string
  actor: string
  actorType: AuditEventInsert['actorType']
  /** Who acted, by id and (for a person) address: the name is theirs to choose. */
  actorId: string
  actorEmail: string | null
  action: string
  target: string
  detail: string
  ip: string | null
  scope: {
    level: AuditEventInsert['level']
    name: string
    colour: string | null
  }
}

export interface AuditListFilter {
  organizationId: string
  level?: AuditEventInsert['level']
  /** Only events at or after this instant. */
  since: string
  /** Matches the actor, the action and the target, ignoring case. */
  search?: string
  /** Events never listed (markers). */
  hiddenEvents: readonly string[]
}

/** An audit page with the number of events the filter matches across every page. */
export interface AuditEventPage {
  data: AuditEventRow[]
  nextCursor: string | null
  total: number
}

/** The actor's other open attempts inside the window. */
export interface FailureCount {
  failures: number
  lastFailureAt: string | null
}

/** Where a project move left the project, and the two organizations' names. */
export interface ProjectMoveOutcome {
  organizationId: string
  lockedAt: string | null
  /** Equals the stamp `moveProjectToOrganization` answered when that call moved it. */
  updatedAt: string
  fromName: string | null
  toName: string | null
  /** The mover's role in the target organization; null when they are not a member of it. */
  moverTargetRole: string | null
  /** Its workflows still deployed: a move leaves their Workers reporting under the organization they left. */
  stillDeployed: number
}

/** What stands in the way of deleting a project. */
export interface ProjectLocks {
  ownLock: boolean
  lockedWorkspaces: string[]
  /** Its workflows still deployed: their Workers would go on running with nothing left to take them down. */
  stillDeployed: number
}

/** What stands in the way of deleting a workspace. */
export interface WorkspaceLocks {
  ownLock: boolean
  /** The project's name when the project is locked. */
  lockedByProject: string | null
  isLastWorkspace: boolean
  /** Its workflows still deployed: their Workers would go on running with nothing left to take them down. */
  stillDeployed: number
}

export interface WorkspaceCounts {
  workflows: number
  deployed: number
  functions: number
  /** Its workflows and functions shared to the project. */
  sharedOut: number
  runs24h: number
  failing: number
  lastRunAt: string | null
}

/** One hour of a workspace's runs: started, finished well, failed. */
export interface RunHour {
  runs: number
  complete: number
  failed: number
}

export interface WorkspaceOverview extends Workspace {
  counts: WorkspaceCounts
  createdByName: string | null
  lockedByName: string | null
  projectName: string
  /** The project's own lock, which covers every workspace in it. */
  projectLockedAt: string | null
  /** Workspaces in the project, this one included: 1 means it is the last. */
  siblings: number
  /** Everyone who can open it, with the rows their role comes from. */
  members: WorkspacePersonRow[]
  /** The viewer's own rows here. */
  viewer: GrantRows
}

/** A project as the scope names it: what the rules need, none of what its pages draw. */
export type ScopeProjectRow = Pick<
  Project,
  'id' | 'organizationId' | 'slug' | 'name' | 'lockedBy' | 'lockedAt'
> &
  Pick<ProjectOverview, 'lockedByName' | 'lockedWorkspaces' | 'viewer'>

export type ScopeWorkspaceRow = Pick<
  Workspace,
  'id' | 'projectId' | 'slug' | 'name' | 'colour' | 'lockedBy' | 'lockedAt'
> &
  Pick<
    WorkspaceOverview,
    'lockedByName' | 'projectName' | 'projectLockedAt' | 'siblings' | 'viewer'
  >

export interface ScopeRows {
  org: Pick<OrgOverview, 'id' | 'slug' | 'name' | 'logo' | 'viewerRole' | 'projectCount'>
  /** Null when no project slug was asked for, or none matched. */
  project: ScopeProjectRow | null
  workspace: ScopeWorkspaceRow | null
}

export interface WorkspaceIds {
  workspaceId: string
  projectId: string
  organizationId: string
}

/** A membership lookup's answer carries the caller's role in the organization. */
export interface MemberRole {
  /** As better-auth stores it: `owner`, `admin`, `member`, or a comma-joined list. */
  role: string
}

export interface CreateWorkspaceData {
  id: string
  projectId: string
  name: string
  slug: string
  description?: string | null
  colour?: string
  createdBy?: string | null
}

export interface UpdateWorkspaceData {
  name?: string
  slug?: string
  /** Becomes the slug only while it is `default` and no sibling has it. */
  slugFromName?: string
  description?: string | null
  colour?: string
}

/** A workflow that moved to another workspace, with that workspace's name. */
export interface MovedWorkflow {
  id: string
  name: string
  movedTo: string
}

export type RunResultFilter = 'succeeded' | 'failed' | 'running'

export interface WorkspaceRunFilter {
  result?: RunResultFilter
  /** Runs created at or after this instant. */
  since?: string
  /** Matches the workflow name or the run id, case-insensitively. */
  search?: string
  /** Only this workflow's runs (still only in the workspace). */
  workflowId?: string
  cursor?: string
  limit?: number
}

/** A run as a list shows it: no input, output or error, which its own page reads. */
export type RunListRow = Pick<
  WorkflowRun,
  'id' | 'workflowId' | 'versionId' | 'versionNumber' | 'status' | 'createdAt' | 'updatedAt'
>

export interface WorkspaceRunRow extends RunListRow {
  workflowName: string
  kind: 'workflow' | 'script'
}

export interface WorkspaceRunPage {
  data: WorkspaceRunRow[]
  nextCursor: string | null
  /** Over the period and search, before the result filter: the filter pills. */
  counts: { all: number; succeeded: number; failed: number; running: number }
  /**
   * With `workflowId`, on a first page (no cursor): that workflow's runs in each
   * of the last 24 hours, oldest first (its page's sparkline), whatever the
   * period. Absent otherwise.
   */
  byHour?: RunHour[]
}

/** A person a summary card names: no address, no role. */
export interface SummaryPerson {
  id: string
  name: string
  image: string | null
}

/** An item a summary card shows: its name, kind and the workspace it lives in. */
export interface SharedSummaryItem {
  id: string
  name: string
  kind: 'workflow' | 'script'
  from: WorkspaceChip
}

/** The workspaces page's three Project-wide cards, in one answer. */
export interface ProjectSummary {
  admins: { count: number; people: SummaryPerson[] }
  projectKeys: number
  variables: { total: number; own: number; inherited: number; first: string[] }
  shared: { count: number; first: SharedSummaryItem[] }
}

/** A failing workflow as the org home's one row shows it. */
export interface FailingSummary {
  workflow: { id: string; name: string; kind: 'workflow' | 'script' }
  project: { slug: string; name: string }
  workspace: { slug: string; name: string; colour: string }
  run: {
    id: string
    workflowId: string
    versionId: string | null
    versionNumber: number | null
    status: string
    createdAt: string
    updatedAt: string
  }
}

/** One failing item on a workspace overview. */
export interface WorkspaceAttentionItem {
  item: { id: string; name: string; kind: 'workflow' | 'script' }
  run: {
    id: string
    workflowId: string
    status: string
    createdAt: string
    error: string | null
  } | null
  /** Failures among the last ten runs, and how many that is. */
  failures: number
  total: number
}

/** One of a workspace's latest finished runs, for its overview table. */
export interface WorkspaceRecentRun {
  id: string
  workflowId: string
  workflowName: string
  kind: 'workflow' | 'script'
  status: string
  createdAt: string
  /** Its last update: for a finished run, when it finished (its duration's end). */
  updatedAt: string
}

/** What a workspace's Overview shows, built in one statement. */
export interface WorkspacePageOverview {
  description: string | null
  /** The project's first workspace, the one it was made with. */
  firstInProject: boolean
  /** The counts its tiles draw: what is failing comes with `needsAttention`. */
  counts: Omit<WorkspaceCounts, 'failing' | 'lastRunAt'>
  /** The last 24 hours, oldest first. */
  runsByHour: RunHour[]
  /** Everyone who can open it, by name, with the rows their role comes from. */
  people: Omit<WorkspacePersonRow, 'lastActiveAt'>[]
  needsAttention: WorkspaceAttentionItem[]
  recent: WorkspaceRecentRun[]
  shared: {
    out: { id: string; name: string }[]
    in: { id: string; name: string; kind: 'workflow' | 'script'; from: WorkspaceChip }[]
  }
}

/** A deployment on a workflow's summary: enough for the band and the header. */
export interface WorkflowDeploySummary {
  id: string
  connectionId: string | null
  connectionName: string | null
  versionId: string | null
  versionNumber: number | null
  versionLocked: number | null
  status: string
  error: string | null
  createdAt: string
}

/**
 * A library item one of the workflow's accounts runs at an older version
 * than the latest published one: the Overview's "redeploy to pick it up"
 * line, one per item and account.
 */
export interface WorkflowLibraryUpdate {
  itemId: string
  /** How the line names it: a module by its slug, a node by its name. */
  name: string
  kind: 'module' | 'node'
  /** The latest published version, which the next deploy bundles. */
  latest: string
  /** The version that account's live deployment bundled. */
  runs: string
  accountId: string
  accountName: string
}

/** Which of a workflow's runs its Runs tab lists: all, or only the failed ones. */
export interface RunsByWorkflowFilter {
  failed?: boolean
}

/** A workflow's page summary: current version, deploys and runs, one statement. */
export interface WorkflowPageSummary {
  currentVersion: { id: string; version: number; locked: number; createdAt: string } | null
  versionCount: number
  lastSuccessfulDeploy: WorkflowDeploySummary | null
  latestDeploy: WorkflowDeploySummary | null
  deployCount: number
  runs: {
    counts: { all: number; succeeded: number; failed: number; running: number }
    total: number
    byHour: RunHour[]
    /**
     * How long the day's runs that finished well took: the median and the
     * slowest 5%, in ms; null with none.
     */
    took: { p50Ms: number | null; p95Ms: number | null }
  }
  /** Library items whose latest published version some account does not run yet. */
  libraryUpdates: WorkflowLibraryUpdate[]
}

/** The org home's "Failing now" tile: a count and the first row behind it. */
export interface OrgHomeSummary {
  /** The projects the viewer can open. */
  projects: number
  /** Workflows live somewhere, in workspaces the viewer can open. */
  deployed: number
  failing: { count: number; first: FailingSummary | null }
  /** Recent activity: the newest deploys, failures and shares the viewer can see. */
  activity: OrgActivityItem[]
}

export type OrgActivityKind = 'deployed' | 'failed' | 'shared'

/**
 * One row of the org home's Recent activity: a successful deploy (with its
 * version), a workflow's latest failed run, or a share to its project.
 */
export interface OrgActivityItem {
  /** The kind and its source row's id: `deployed:<deployment id>`. */
  id: string
  kind: OrgActivityKind
  workflow: { name: string; kind: 'workflow' | 'script' }
  /** The deployed version's number; null for a failure or a share. */
  version: number | null
  project: { slug: string; name: string }
  workspace: { slug: string; name: string; colour: string }
  at: string
}

/** A workspace's settings tab pills, without opening any tab. */
export interface WorkspaceSettingsCounts {
  members: number
  keys: number
  variables: number
}

/** Resources' two tab pills. */
export interface ResourceCounts {
  installedNodes: number
  variables: number
}

/** A workflow whose latest run failed, with where it lives and that run. */
// Access below the organization (B2): the membership rows one person's
// standing comes from, and what the people pages read. The role table that
// turns rows into roles is `resolveRoles` in @awaitstep/ir; the adapters
// render the same table as SQL (`RoleFields`) to hide what someone may not
// open, and hand the rows up so the API resolves the roles it answers with.

export type ProjectMember = InferSelectModel<typeof projectMembers>
export type WorkspaceMember = InferSelectModel<typeof workspaceMembers>
export type InvitationPlace = InferSelectModel<typeof invitationPlaces>
export type AccessRequest = InferSelectModel<typeof accessRequests>
export type Invitation = InferSelectModel<typeof invitation>

export type ProjectGrant = ProjectMember['role']
export type WorkspaceGrant = WorkspaceMember['role']

/** A workspace grant as a write left it, with the person's name for the audit log (B7). */
/** `personName`: the person's name, or their email when the name is blank (for the audit log). */
/** A grant as its write answers it: where, who and the role, with the person's name for the audit log. */
export type NamedWorkspaceMember = Pick<WorkspaceMember, 'workspaceId' | 'userId' | 'role'> & {
  personName: string | null
}
export type NamedProjectMember = Pick<ProjectMember, 'projectId' | 'userId' | 'role'> & {
  personName: string | null
}

/** The rows behind one person's standing at one place; null where there is no row. */
export interface GrantRows {
  /** As better-auth stores it (`owner`, `admin`, `member`); null outside the organization. */
  orgRole: string | null
  projectGrant: ProjectGrant | null
  workspaceGrant: WorkspaceGrant | null
}

/** A project the caller can open, with their rows there; `workspace` when one was asked for. */
export interface ProjectAccess extends GrantRows {
  /** What a request's scope reads of its project: read on every project-scoped request. */
  project: Pick<Project, 'id' | 'organizationId' | 'name' | 'slug'>
  workspace: WorkspaceChip | null
}

export interface WorkspaceAccess extends GrantRows, WorkspaceIds {
  /** The names the audit log records (B7), from the same read. */
  workspaceName: string
  projectName: string
}

/**
 * A workflow as a request holds it: what the scope checks and most handlers
 * read. Its variables (encrypted secrets among them), trigger code,
 * dependencies and legacy deploy config stay in the database until a handler
 * that uses them reads them itself.
 */
export type WorkflowScope = Omit<
  Workflow,
  'envVars' | 'triggerCode' | 'dependencies' | 'deployConfig'
>

/**
 * The columns a request does not hold of its workflow: read, by primary key,
 * by the handler that builds, checks or answers with them.
 */
export type WorkflowBuildColumns = Pick<
  Workflow,
  'envVars' | 'triggerCode' | 'dependencies' | 'deployConfig'
>

/** A workflow the caller can open, with their rows in its workspace. */
export interface WorkflowAccess extends GrantRows {
  workflow: WorkflowScope
  organizationId: string
}

/**
 * A workflow the caller can open inside the project a request names, with what
 * that request's scope carries: the project, and the workspace it named, if any.
 */
export interface WorkflowInProjectAccess extends WorkflowAccess {
  project: Pick<Project, 'id' | 'organizationId' | 'name'>
  /** The workspace the request named (not always the workflow's own); null when it named none. */
  named: WorkspaceChip | null
}

/** Someone who can open a workspace, with the rows their role there comes from. */
export interface WorkspacePersonRow extends GrantRows {
  id: string
  name: string
  /** Null where the read was asked for the reader's own address only, and this is someone else. */
  email: string | null
  image: string | null
  /** Their latest session's activity, or null. */
  lastActiveAt: string | null
}

/**
 * How much of each workspace's roster a list reads: none of it, everyone with
 * only the reader's own address, or everyone with their address.
 */
export type WorkspacePeopleRead = 'none' | 'named' | 'addressed'

/** A project as its own endpoints answer it: no lock columns, which its lock endpoint answers. */
export type ProjectRecordRow = Omit<Project, 'lockedBy' | 'lockedAt'>
/** A workspace as its own endpoints answer it: no lock columns. */
export type WorkspaceRecordRow = Omit<Workspace, 'lockedBy' | 'lockedAt'>

/** One row of Project settings → Members: everyone who can open any of its workspaces. */
export interface ProjectMemberRow {
  id: string
  name: string
  email: string
  image: string | null
  orgRole: string
  projectGrant: ProjectGrant | null
  /** Their grants in the project's workspaces the viewer can open. */
  workspaces: (WorkspaceChip & { role: WorkspaceGrant })[]
}

/** One place an org member can work, for the Members page's "Has access to". */
export interface OrgMemberPlace {
  projectId: string
  projectName: string
  workspaceCount: number
  /** Null for a project-wide role. */
  workspaceId: string | null
  workspaceName: string | null
  role: string
}

export interface OrgMemberRow {
  id: string
  name: string
  email: string
  image: string | null
  role: string
  joinedAt: string
  /** Only in projects the viewer can open. */
  places: OrgMemberPlace[]
}

/** What the access editor loads: the person, every project with its workspaces, and their rows. */
export interface PersonAccessRows {
  person: { id: string; name: string; email: string; image: string | null }
  role: string
  joinedAt: string
  /** The project named as the one they are being added to, when it is the organization's. */
  addToProjectId: string | null
  projects: { id: string; name: string; workspaces: WorkspaceChip[] }[]
  projectGrants: { projectId: string; role: ProjectGrant }[]
  workspaceGrants: { workspaceId: string; role: WorkspaceGrant }[]
}

/** What saving the access editor writes: the org role and the rows that replace theirs. */
export interface AccessGrantData {
  orgRole: string
  projects: { projectId: string; role: ProjectGrant }[]
  workspaces: { workspaceId: string; role: WorkspaceGrant }[]
}

/**
 * One read before a write that names ids: how many of the named projects,
 * workspaces and people are the organization's, and the role of one person
 * in it (null when no `userId` was asked about, or they are not a member).
 */
export interface InOrgCheck {
  role: string | null
  /**
   * How the audit log names the `userId` person (B7): their name, or their email
   * when the name is blank; null when none was asked or found.
   */
  name: string | null
  users: number
  projects: number
  workspaces: number
}

/** Why a project add was refused (`projectGrantRows`). */
export interface ProjectGrantRows {
  orgRole: string | null
  projectGrant: ProjectGrant | null
  /** They hold a grant in at least one of the project's workspaces. */
  workspaceGrants: boolean
  /** How many of the workspace ids asked about are the project's. */
  workspacesInProject: number
}

export interface ProjectGrantData {
  projectId: string
  userId: string
  role: ProjectGrant
  createdBy: string
}

export interface WorkspaceGrantData {
  workspaceId: string
  userId: string
  role: WorkspaceGrant
  createdBy: string
}

export interface InvitationPlaceRow {
  projectId: string
  projectName: string
  projectSlug: string
  workspaceId: string | null
  workspaceName: string | null
  workspaceSlug: string | null
  role: string
}

/** A pending invitation as Org Members lists it. */
export interface InvitationRow {
  id: string
  email: string
  role: string
  expiresAt: string
  createdAt: string
  askedForNewAt: string | null
  inviter: { id: string; name: string }
  /** Only places in projects the viewer can open. */
  places: InvitationPlaceRow[]
}

/** An invitation as the invite page reads it: the row, its organization and inviter, every place. */
export interface InvitationView {
  invitation: Invitation
  org: { id: string; slug: string; name: string; logo: string | null }
  inviter: { id: string; name: string; email: string; image: string | null }
  places: InvitationPlaceRow[]
}

export interface CreateInvitationData {
  id: string
  organizationId: string
  email: string
  role: string
  inviterId: string
  expiresAt: string
  places: { id: string; projectId: string; workspaceId: string | null; role: string }[]
}

/**
 * One read before inviting: how many of the places' projects and workspaces
 * are the organization's, and which of the addresses are already members or
 * already have an open invitation (lowercased).
 */
export interface InvitationChecks {
  projects: number
  workspaces: number
  members: string[]
  pending: string[]
  /** The words the invitations' emails share, when the caller named who sends them and where to. */
  wording: InvitationWording | null
}

/** What an invitation's email says besides its own address and link. */
export interface InvitationWording {
  orgName: string
  inviterName: string
  /** The first place it opens, by project then workspace name; null for an org-wide invite. */
  firstPlace: InvitationPlaceRow | null
}

/** An invitation given a fresh week, as its email reads. */
export interface ResentInvitation extends InvitationWording {
  email: string
  role: string | null
}

/** An invitation waiting for the session's address, for /dashboard's "Waiting for you". */
export interface PendingInvitationRow {
  id: string
  org: { slug: string; name: string; logo: string | null }
  inviterName: string
  role: string
  expiresAt: string
  /** Where it leads, first one first, as the invite page names them. */
  places: InvitationPlaceRow[]
}

export interface AcceptInvitationData {
  invitationId: string
  userId: string
  /** The member row's id, should one need creating. */
  memberId: string
  now: string
}

/** A Viewer's edit-access request with its two people named. */
export interface AccessRequestRow {
  id: string
  workspaceId: string
  from: { id: string; name: string }
  to: { id: string; name: string }
  status: AccessRequest['status']
  createdAt: string
}

/** A request as the person it was sent to decides it: with where it is and the asker's standing now. */
export interface AccessRequestDecision {
  /** Whose request it is, and whether it is still open. */
  request: Pick<AccessRequest, 'id' | 'status' | 'userId'>
  workspace: { id: string; name: string; projectId: string; organizationId: string }
  asker: GrantRows & { name: string }
  /** The rows of whoever is deciding, in the same workspace: whether they may. */
  decider: GrantRows
}

// Inbox (B8)

export type NotificationKindValue = 'failure' | 'request' | 'expiry' | 'people' | 'deploy'

/**
 * Who a notification goes to, before the organization filter: only people
 * in its organization who can still see its place receive it.
 */
export type NotificationRecipients =
  | { users: string[] }
  /** The workflow's creator and its workspace's admins (explicit grants). */
  | { workflowWatchers: { workflowId: string } }
  /** Admins (explicit grants) of the project's workspaces other than this one. */
  | { otherWorkspaceAdmins: { projectId: string; workspaceId: string } }
  /** Whoever can replace the connection's token: its creator and the org's owners and admins. */
  | { connectionKeepers: { connectionId: string } }

export interface NotificationInsert {
  /** Each row's id is `<idPrefix>_<recipient id>`. */
  idPrefix: string
  organizationId: string
  kind: NotificationKindValue
  event: string
  needsAction: boolean
  /** Repeats with the same key (per person) fold into one row. */
  groupKey: string
  projectId: string | null
  workspaceId: string | null
  accessRequestId?: string | null
  /** Facts the sentence is written from. Never a secret value. */
  meta: Record<string, unknown>
  recipients: NotificationRecipients
  /** The person who acted: never told about it. */
  excludeUserId?: string | null
  /** A repeat leaves the row (`keep`) or counts it again, unread (`fold`). */
  onRepeat: 'keep' | 'fold'
  now: string
}

/** Whose connection a token check was stored on (`recordConnectionTokenCheck`). */
export interface CheckedConnectionPlace {
  organizationId: string
  organizationSlug: string
  /** Null for the organization's own account. */
  projectSlug: string | null
  projectName: string | null
}

/** A person a write reached; `count` 1 means the row is new in its group. */
export interface NotifiedRecipient {
  userId: string
  email: string
  name: string
  /** The organization's slug, for links in the email. */
  orgSlug: string
  /** An organization owner or admin: only they are shown other people's addresses. */
  isOrgAdmin: boolean
  count: number
}

export interface ExpiringKeysCheck {
  /** Each row's id is `<idPrefix>_<key id>_<7d|1d>`. */
  idPrefix: string
  event: string
  kind: NotificationKindValue
  needsAction: boolean
  now: string
  /** Keys expiring before this are warned once. */
  warnBefore: string
  /** …and once more before this. */
  lastWarnBefore: string
}

/** A notification as the Inbox reads it, before it is put in words. */
export interface NotificationListRow {
  id: string
  event: string
  count: number
  meta: Record<string, unknown>
  at: string
  read: boolean
  needsAction: boolean
  place: {
    level: 'organization' | 'project' | 'workspace'
    orgName: string
    projectSlug: string | null
    projectName: string | null
    workspaceSlug: string | null
    workspaceName: string | null
  }
  request: {
    id: string
    status: 'pending' | 'approved' | 'declined'
    asker: string
    /** Approved when they could already edit: nothing was granted. */
    alreadyEditing: boolean
  } | null
}

export interface NotificationList {
  rows: NotificationListRow[]
  counts: { all: number; unread: number; action: number }
}

/** The rail's markers: the Inbox's unread count, and whether What's new has an unseen note. */
export interface RailMarkersRow {
  unread: number
  whatsNew: boolean
  /** The Assistant isn't switched off, and has somewhere it can build for them, or they have no project yet. */
  assistant: boolean
}

/** When someone last closed What's new, and the notes it showed them. */
export interface ReleaseVisitRow {
  seenAt: string
  seenIds: string[]
}

/** What ends the first-run screens for someone in no organization: their name, and a place to start in. */
export interface FirstPlaceInsert {
  userId: string
  /** The person's name, saved with the rest. */
  userName: string
  /** Their row as the organization's owner. */
  memberId: string
  organization: { id: string; name: string; slug: string }
  project: { id: string; name: string; slug: string; defaultWorkspaceId: string }
}

/** Where someone's own organization opens. */
export interface FirstPlaceSlugs {
  organization: string
  /** Null when it has no project (any more). */
  project: string | null
  /** The project's id. Without it the first run can't offer to name the project. */
  projectId?: string | null
}

export interface FirstPlaceResult {
  /** False when the person had been through already, or was in an organization. */
  created: boolean
  /** The place made, or the first one they own; null when they own none. */
  place: FirstPlaceSlugs | null
}

/** Your account › Profile (B10): the person and their organizations. */
export interface AccountProfileRow {
  person: { id: string; name: string; email: string; image: string | null; emailVerified: boolean }
  orgs: {
    id: string
    slug: string
    name: string
    logo: string | null
    role: string
    projectCount: number
    onlyOwner: boolean
  }[]
}

/** Your account › Sign-in methods: the address they sign in with and each linked provider. */
export interface SignInLinksRow {
  email: string
  /** Each linked provider (`github`, `google`) and when it was linked. */
  providers: { id: string; providerId: string; connectedAt: string }[]
}

/** Whether an authenticator app is on, and the person's passkeys, oldest first. */
export interface SecondStepRow {
  authenticator: boolean
  passkeys: { id: string; name: string | null; createdAt: string | null }[]
}

/** What decides whether a session must confirm before a sensitive action. */
export interface ConfirmStateRow {
  /** When this session last proved a second step, or null. */
  confirmedAt: string | null
  authenticator: boolean
  passkey: boolean
  /** Until when codes are refused after too many wrong ones, or null. */
  lockedUntil: string | null
}

/** A session as the Sessions page lists it, before its user agent and address are read. */
export interface AccountSessionRow {
  id: string
  userAgent: string | null
  ipAddress: string | null
  createdAt: string
  updatedAt: string
  current: boolean
}

/** Download JSON's rows: the person's own, nothing their organizations own. */
export interface AccountExportRow {
  name: string
  email: string
  photo: boolean
  providers: { id: string; providerId: string; connectedAt: string }[]
  sessions: AccountSessionRow[]
  memberships: {
    organization: string
    role: string
    projects: { name: string; role: string }[]
    workspaces: { project: string; name: string; role: string }[]
  }[]
}

/** Whose an uploaded image is: a person's photo or an organization's logo. */
export type ImageOwnerKind = 'user' | 'org'

export interface ImageOwner {
  kind: ImageOwnerKind
  id: string
}

/** A new `image` row; `data` only when the database store keeps the bytes. */
export interface ImageInsert {
  id: string
  ownerKind: ImageOwnerKind
  ownerId: string
  contentType: string
  bytesLen: number
  width: number
  height: number
  createdAt: string
  data?: Uint8Array | null
}

/** An image its owner still names, as `/api/images/:id` serves it. */
export interface ServableImage {
  contentType: string
  bytesLen: number
  /** The bytes when the row holds them (the database store), else null. */
  data: Uint8Array | null
}

/** A photo or logo still held inline as a `data:` URL. */
export interface InlineImageRow {
  ownerKind: ImageOwnerKind
  ownerId: string
  value: string
}

/** A workflow or function a call node may pick: what its picker lists. */
export interface CallOptionRow {
  id: string
  name: string
  /** The workspace that shares it, or null when it is in the caller's own. */
  sharedFrom: string | null
  /** Its workspace's slug, for the link that opens it. */
  workspaceSlug: string
  /** The accounts it is live on, by name, with the version live there. */
  liveOn: { account: string; version: number | null }[]
}

/** A picked call target within the caller's reach, as it is live on a deploy's account. */
export interface ResolvedCallTargetRow {
  id: string
  name: string
  kind: 'workflow' | 'script'
  /** What its newest successful deploy there went out as; null when it isn't live there. */
  serviceName: string | null
  deployedName: string | null
  entryClass: string | null
  /**
   * The inputs the Trigger node of the version live there declares (its
   * `trigger.inputs`, as saved), and the method its HTTP trigger answers
   * (null when HTTP is off). Both null when it isn't live there.
   */
  liveInputs: unknown[] | null
  liveMethod: string | null
}

/** What a called workflow or function's current version declares it takes, from its Trigger node. */
export interface CallTargetInputsRow {
  id: string
  name: string
  kind: 'workflow' | 'script'
  /** Its `trigger.inputs`, as saved; null when it has no Trigger node or no version. */
  inputs: unknown[] | null
  /** The method its HTTP trigger answers; null when HTTP is off. */
  method: string | null
}

/** A picked call target that isn't live everywhere its caller is: what a save warns about. */
export interface CallNotLiveRow {
  id: string
  name: string
  /** The accounts the caller is live on where it isn't. */
  missingOn: string[]
  /** Whether it is live on any account. */
  liveAnywhere: boolean
}

/**
 * The names a workflow's call nodes use that it may not call, those that name no workflow at all, and
 * those that name the workflow itself; and each name that is a workflow's id, with its kind.
 */
export interface CallTargetsOutOfReach {
  unreachable: string[]
  unknown: string[]
  self: string[]
  /** The asked names that are an id, as asked: what that workflow or function is called, and which it is. */
  ids: { id: string; name: string; kind: 'workflow' | 'script' }[]
}
