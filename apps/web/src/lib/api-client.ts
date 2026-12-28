import { secondStepSetupHref } from './second-step-setup'
import type { SaveWarning } from './save-warnings'
import type {
  ConnectionSummary as ApiConnectionSummary,
  ItemBindings,
  ItemTestStart,
  ItemCallOption,
  ItemCallPicked,
  ItemCallInputs,
  ItemProfileBinding,
  ItemCallTarget,
  ItemDeploy,
  ItemDeployAccounts,
  ItemDeployInFlight,
  ItemDeploymentDetail,
  ItemDeployments,
  ItemCodeChanges,
  ItemEnvVars,
  ItemNodes,
  ItemPlacedNodes,
  RunPage,
  RunPageState,
  ItemHead,
  ItemLiveAccount,
  ItemOverview,
  ItemPlace,
  ItemRemoval,
  ItemRunTarget,
  ItemRuns,
  ItemRunStatus,
  ItemVersions,
  LiveDeployment,
  WorkflowTrigger,
} from '@awaitstep/ir'
import type {
  ItemDeploySettings,
  FunctionCallResponse,
  ProviderCapabilities,
  RunStepAttempt,
  RuntimeRequirement,
  SourceDiagnostic,
  TriggerSaveNotice,
} from '@awaitstep/codegen'
import type {
  GeneratedFile,
  StepManifest,
  TestSessionResponse,
  TestSessionRuntime,
} from '@awaitstep/codegen'
import { useOrgStore } from '../stores/org-store'
import { API_BASE, pathSegment } from './api-path'
import { askToConfirm, confirmRefusal } from './confirm-gate'

export { API_BASE }

export interface PaginatedResponse<T> {
  data: T[]
  nextCursor: string | null
}

export interface PaginationOptions {
  cursor?: string
  limit?: number
}

function withPagination(path: string, opts?: PaginationOptions): string {
  if (!opts) return path
  const params = new URLSearchParams()
  if (opts.cursor) params.set('cursor', opts.cursor)
  if (opts.limit) params.set('limit', String(opts.limit))
  const qs = params.toString()
  if (!qs) return path
  const sep = path.includes('?') ? '&' : '?'
  return `${path}${sep}${qs}`
}

interface ErrorBody {
  message: string
  /**
   * The API answered JSON with a reason (`error`, `message` or `details`). An
   * HTML page from a proxy or a bare status has none: its text is never shown.
   */
  hasReason: boolean
  /**
   * The form field the error points at: a validation failure's first issue
   * path, or the `field` a route names itself ("token", "emails").
   */
  field?: string
  /** What a prepare found while failing (a 422 from `/source`), each with the node it is about. */
  diagnostics: ApiDiagnostic[]
}

/** One finding the API sent with an error: where it came from, what it says, which node. */
export interface ApiDiagnostic {
  source: string
  message: string
  nodeId?: string
}

function readDiagnostics(value: unknown): ApiDiagnostic[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): ApiDiagnostic[] => {
    const entry = item as Record<string, unknown> | null
    if (typeof entry?.source !== 'string' || typeof entry.message !== 'string') return []
    const nodeId = typeof entry.nodeId === 'string' ? entry.nodeId : undefined
    return [{ source: entry.source, message: entry.message, ...(nodeId && { nodeId }) }]
  })
}

/** The human-readable error an API response carries, or a plain status line when it has none. */
async function readErrorBody(res: Response): Promise<ErrorBody> {
  const bare = { message: `Request failed (${res.status})`, hasReason: false, diagnostics: [] }
  const text = await res.text().catch(() => '')
  try {
    const json = JSON.parse(text) as {
      error?: string
      message?: string
      field?: string
      details?: { path?: string; message?: string }[]
      diagnostics?: unknown
    }
    const issue = json.details?.[0]
    const reason = issue?.message ?? json.error ?? json.message
    if (typeof reason !== 'string' || !reason.trim()) return bare
    return {
      message: reason,
      hasReason: true,
      field: issue?.path || json.field || undefined,
      diagnostics: readDiagnostics(json.diagnostics),
    }
  } catch {
    return bare
  }
}

/** A non-2xx API response; `message` is the server's human-readable error. */
export class ApiError extends Error {
  /** The server's `X-Request-Id`, for "Error ID …" on error states. */
  readonly requestId: string | undefined
  /** The form field the error belongs to, when the server named one. */
  readonly field: string | undefined
  /** False when the response carried no reason (a proxy's page, an empty body): show a general line. */
  readonly hasReason: boolean
  /** The findings the response listed with the error; empty when it listed none. */
  readonly diagnostics: readonly ApiDiagnostic[]

  constructor(
    message: string,
    readonly status: number,
    extra: {
      requestId?: string
      field?: string
      hasReason?: boolean
      diagnostics?: readonly ApiDiagnostic[]
    } = {},
  ) {
    super(message)
    this.name = 'ApiError'
    this.requestId = extra.requestId
    this.field = extra.field
    this.hasReason = extra.hasReason ?? true
    this.diagnostics = extra.diagnostics ?? []
  }
}

function send(path: string, options?: RequestInit): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
    ...options,
  })
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let res = await send(path, options)
  // A sensitive change from a session that hasn't confirmed lately: ask, then send it again.
  if (res.status === 403) {
    const body: unknown = await res
      .clone()
      .json()
      .catch(() => null)
    const ways = confirmRefusal(body)
    if (ways && (await askToConfirm(ways))) res = await send(path, options)
    // The instance began requiring a second step while this person was signed in.
    const setup = typeof window === 'undefined' ? null : secondStepSetupHref(body, window.location)
    if (setup) window.location.assign(setup)
  }

  if (!res.ok) throw await apiErrorOf(res)

  if (res.status === 204) return undefined as T
  return res.json()
}

/** What a refused response says, as the error every call throws for it. */
export async function apiErrorOf(res: Response): Promise<ApiError> {
  const { message, field, hasReason, diagnostics } = await readErrorBody(res)
  return new ApiError(message, res.status, {
    requestId: res.headers.get('x-request-id') ?? undefined,
    field,
    hasReason,
    diagnostics,
  })
}

/** Which organization and project a client's calls name. */
export interface ApiScope {
  organizationId: string | null
  projectId: string | null
}

function withParam(path: string, name: string, value: string): string {
  const sep = path.includes('?') ? '&' : '?'
  return `${path}${sep}${name}=${encodeURIComponent(value)}`
}

/** The old shell's scope: the org/project switcher's choice. */
function storeScope(): ApiScope {
  const { activeOrganizationId, activeProjectId } = useOrgStore.getState()
  return { organizationId: activeOrganizationId, projectId: activeProjectId }
}

export interface DeployConfig {
  route?: {
    pattern: string
    zoneName: string
  }
}

export interface WorkflowSummary {
  id: string
  name: string
  /** Null when it has none: the API stores an empty description as null. */
  description?: string | null
  /**
   * `'workflow'` (default) or `'script'`. Scripts are fetch-only entries —
   * no durable runtime, no instance lifecycle.
   */
  kind?: 'workflow' | 'script'
  envVars?: string | null
  triggerCode?: string | null
  dependencies?: string | null
  deployConfig?: string | null
  currentVersionId?: string | null
  deployStatus?: string | null
  deployVersionId?: string | null
  lastRunStatus?: string | null
  lastRunAt?: string | null
  /** The workspace it lives in; every workflow has one since workspaces (B1). */
  workspaceId?: string
  /** Set while it's shared to the project (who shared it). */
  sharedBy?: string | null
  createdAt: string
  updatedAt: string
}

export interface WorkflowVersion {
  id: string
  workflowId: string
  version: number
  ir: string
  locked: number
  createdAt: string
  /** In a list: who saved it last; null before authors were kept (or once they're removed). */
  createdByName?: string | null
}

export interface VersionSummary {
  id: string
  version: number
  locked: number
  createdAt: string
  /** Who saved it last; null before authors were kept (or once they're removed). */
  createdByName?: string | null
}

export interface DeploymentSummary {
  id: string
  workflowId: string
  /** Null once that version is deleted; `version` still says which it was. */
  versionId: string | null
  connectionId: string | null
  serviceName: string
  /**
   * 'success', 'failed' or 'taken_down' (kept as history once its account was
   * taken down); while it runs 'deploying', 'cancelling' or 'uploading', and
   * 'cancelled' when it was stopped before the upload.
   */
  status: string
  error: string | null
  /** When it settled (while it runs, when it started). */
  createdAt: string
  /** When it started; null on deployments from before it was kept. */
  startedAt?: string | null
  takenDownAt?: string | null
  /** Who deployed it; null before authors were kept (or once they're removed). */
  createdByName?: string | null
  /** Who cancelled it; null unless it was cancelled (or once they're removed). */
  cancelledByName?: string | null
  /** In a list: its version's number (kept after the version is deleted) and lock (1 locked). */
  version?: number | null
  versionLocked?: number | null
  /** In a list: its account's name; null once the account is deleted. */
  connectionName?: string | null
}

/** The latest version's identity: what a save names as its base, and what the poll compares. */
export interface VersionRef {
  id: string
  graphHash: string
}

/** A version as a save returns it, with the precondition for the next save. */
export type SavedVersion = WorkflowVersion & {
  graphHash: string
  /** Saved all the same: what a deploy, a test session or a local run would refuse it for. */
  warnings?: SaveWarning[]
}

export interface WorkflowFull {
  workflow: WorkflowSummary
  version: WorkflowVersion | null
  /** The save precondition for `version` (`baseGraphHash`); null without a version. */
  graphHash: string | null
  versions: VersionSummary[]
  /** What is live on each account, newest first. */
  liveDeployments: LiveDeployment[]
  /** The project's handler modules, as far as the canvas needs to know. */
  handlers: {
    /** The project uses handler modules; `workflow.triggerCode` is then null. */
    modules: boolean
    /** Queues with a `handlers/queue/<name>.ts` consumer. */
    consumedQueues: string[]
  }
}

/**
 * A version's presentation source as `GET /workflows/:id/source` returns it:
 * the provider-neutral module, env, runtime, step and project files. Provider
 * entries and platform adapters are deploy artifacts and are not part of it.
 */
/**
 * Something wrong with the workflow that did not stop the source being
 * produced. Re-exported from codegen, which owns the shape — three copies
 * of it used to drift because the data arrives as JSON and nothing checks.
 */
export type { SourceDiagnostic }

/** A disposable worker running this workflow before it is deployed. */
export interface TestSession {
  id: string
  workflowId: string | null
  versionId: string | null
  runtime: TestSessionRuntime
  status: 'starting' | 'running' | 'stopped' | 'failed'
  error: string | null
  createdAt: string
  lastUsedAt: string
  /**
   * The project files the session was built from, `{ path: hash }`. Null for a
   * session started before manifests were stored: it cannot say what changed.
   */
  files: Record<string, string> | null
  /** The hash of the saved graph the session was built from; null for an older session. */
  graphHash?: string | null
  /**
   * The steps that call another workflow or function, when the session runs only its own code: the
   * first few by name, and how many there are. Null when every call runs.
   */
  callsNotRun?: { steps: string[]; count: number } | null
  /** What the session's runner shows and does, beyond a run's status and send-event. */
  capabilities?: { steps: boolean; terminate: boolean; schedules?: boolean }
  /**
   * Null when the session's code has no schedules; otherwise whether Start
   * schedule is on and its next fires (ISO, at most ten; none while off).
   */
  schedules?: { running: boolean; upcoming: string[] } | null
}

export interface StartTestSessionResponse {
  session: TestSession
  /** True when this is the session the user already had. */
  reused: boolean
}

/** The worker's own response, not the API's. */
export type TestSessionTriggerResponse = TestSessionResponse

export interface WorkflowSource {
  /** Null for a workflow with no saved version: only project files, nothing generated. */
  versionId: string | null
  /** Null when there is no version to generate an entry from. */
  entry: string | null
  /** The file to open first: a workflow's portable definition, else the entry. Null without a version. */
  primary?: string | null
  files: SourceFile[]
  manifest: StepManifest | null
  /** Provider-scoped primitives and bindings the workflow needs. */
  requirements?: RuntimeRequirement[]
  /** The Library modules bundled under `modules/<slug>/`; absent from an older API. */
  library?: BundledLibraryModule[]
  /** Empty when the workflow is healthy; never absent. */
  diagnostics: SourceDiagnostic[]
}

/** A Library module a workflow's bundle carries, at the published version it carries. */
export interface BundledLibraryModule {
  itemId: string
  slug: string
  owner: 'workspace' | 'project'
  version: string
}

/**
 * The Library modules a workflow's code imports, saved or not, resolved as
 * its next deploy would resolve them (`GET …/source/modules?slugs=`).
 */
export interface EditorLibraryModules {
  /** Every module the imports reach, at their published versions. */
  modules: BundledLibraryModule[]
  /** Their files under `modules/<slug>/`, without hashes: Library code is not the workflow's to write. */
  files: GeneratedFile[]
  /** Why an import would not resolve or ship; empty when every one would. */
  diagnostics: SourceDiagnostic[]
}

/**
 * A bundle file as `GET /source` returns it. Project-owned files carry the
 * content hash the file routes serve as ETag, taken from the same read as
 * the text, so an edit started from this response has a precondition that
 * matches what was actually read. Generated files have none.
 */
export interface SourceFile extends GeneratedFile {
  hash?: string
}

export interface ProjectFileSummary {
  path: string
  /** Content hash; the API serves it as the file's ETag. */
  hash: string
  size: number
  updatedAt: string
}

export interface ProjectFileContent extends ProjectFileSummary {
  source: string
}

/**
 * What the annotations declared that modules cannot carry — provider-shaped;
 * these are the provider credential keys the UI knows how to describe.
 */
export interface HandlerDeclarations {
  crons?: string[]
  queueConfigs?: { queue: string }[]
  [key: string]: unknown
}

/** Where the annotation file's handlers would land, and the settings only the deployment config can hold. */
export interface HandlerConversionPreview {
  /** Where the conversion reads from: the stored handlers.ts, the legacy setting, or the current version's IR. */
  source: 'file' | 'setting' | 'version'
  paths: string[]
  declarations: HandlerDeclarations
}

export interface HandlerConversionResult extends Omit<HandlerConversionPreview, 'paths'> {
  files: ProjectFileSummary[]
  /** The declarations were folded into the stored deployment configs. */
  deploymentConfigUpdated: boolean
}

/** The declarations a conversion leaves for the deployment config, worded for a notice; empty when none. */
export function describeHandlerDeclarations(declarations: HandlerDeclarations): string[] {
  const facts: string[] = []
  if (declarations.crons?.length) facts.push(`cron triggers ${declarations.crons.join(', ')}`)
  if (declarations.queueConfigs?.length) {
    facts.push(`queue settings for ${declarations.queueConfigs.map((q) => q.queue).join(', ')}`)
  }
  return facts
}

/**
 * What a write is conditional on: the hash the caller read (`If-Match`), or
 * that the path is still free (`If-None-Match: *`). Every write from the
 * workspace carries one, so nothing an agent wrote meanwhile is overwritten
 * without the user choosing to.
 */
export type WritePrecondition = { ifMatch: string } | { ifNoneMatch: true }

/**
 * A conditional write or delete the server refused: the file changed since
 * it was read, or already exists (`currentHash` is what is stored now).
 */
export class ProjectFileConflictError extends Error {
  /** A refusal: its message is the server's reason. */
  readonly status = 409

  constructor(
    message: string,
    readonly currentHash: string | null,
  ) {
    super(message)
    this.name = 'ProjectFileConflictError'
  }
}

/**
 * A save the server refused because the workflow's graph moved since it was
 * loaded (`baseGraphHash` is not the latest version's). Nothing was written;
 * `currentVersionId`/`currentGraphHash` are what is stored now (null while
 * the workflow has no version).
 */
export class VersionConflictError extends Error {
  /** A refusal: its message is the server's reason. */
  readonly status = 409

  constructor(
    message: string,
    readonly currentVersionId: string | null,
    readonly currentGraphHash: string | null,
  ) {
    super(message)
    this.name = 'VersionConflictError'
  }
}

async function versionRequest<T>(path: string, options: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options,
  })
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string
      currentVersionId?: string | null
      currentGraphHash?: string | null
    }
    throw new VersionConflictError(
      body.error ?? 'Conflict',
      body.currentVersionId ?? null,
      body.currentGraphHash ?? null,
    )
  }
  if (!res.ok) {
    const { message, field, hasReason, diagnostics } = await readErrorBody(res)
    throw new ApiError(message, res.status, {
      requestId: res.headers.get('x-request-id') ?? undefined,
      field,
      hasReason,
      diagnostics,
    })
  }
  return res.json()
}

export function encodeProjectPath(path: string): string {
  return path.split('/').map(pathSegment).join('/')
}

export async function projectFileRequest<T>(path: string, options: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...options,
  })
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string
      currentHash?: string | null
    }
    throw new ProjectFileConflictError(body.error ?? 'Conflict', body.currentHash ?? null)
  }
  if (!res.ok) {
    const { message, hasReason } = await readErrorBody(res)
    throw new ApiError(message, res.status, { hasReason })
  }
  if (res.status === 204) return undefined as T
  return res.json()
}

export interface RunSummary {
  id: string
  workflowId: string
  /** Null once that version is deleted; `versionNumber` still says which it was. */
  versionId: string | null
  versionNumber: number | null
  connectionId: string | null
  instanceId: string
  status: string
  output: string | null
  error: string | null
  /** How it was started; null on runs from before it was kept. Only the run's own read sends it. */
  trigger?: 'dashboard' | 'api' | 'schedule' | 'workflow' | 'direct' | null
  /** Whether its start payload was kept. Only the run's own read sends it. */
  hasParams?: boolean
  /** A function call's HTTP status; null when no answer came. Only the run's own read sends it. */
  responseStatus?: number | null
  /** A function call's measured time. Only the run's own read sends it. */
  durationMs?: number | null
  createdAt: string
  updatedAt: string
}

export type RunStepKind = 'do' | 'sleep' | 'waitForEvent' | 'rollback' | 'inline' | 'block'
export type RunStepStatus = 'running' | 'waiting' | 'complete' | 'errored'

/** One provider-reported durable step occurrence within a run (F8 telemetry). */
export interface RunStep {
  id: string
  /** Owning canvas node, when the deploy manifest could attribute the label. */
  nodeId: string | null
  stepName: string
  kind: RunStepKind
  /** 1-based occurrence per (label, kind) — loop iterations repeat a label. */
  stepIndex: number
  status: RunStepStatus
  attemptCount: number
  error: string | null
  startedAt: string | null
  endedAt: string | null
}

/** A selected step's output and tries (`GET …/steps/:stepId`). */
export interface RunStepExtras {
  /** Null when it returned nothing, or when the output was cut (see `outputPreview`). */
  output: unknown
  outputTruncated: boolean
  /** The first 64 KB of a cut output, as text. */
  outputPreview: string | null
  /** Oldest first. */
  attempts: RunStepAttempt[]
}

export interface RunStepsResponse {
  data: RunStep[]
}

/** A connection as `GET /connections` lists it: the account by suffix, never its credentials. */
export type ConnectionSummary = ApiConnectionSummary

export interface ApiKeySummary {
  id: string
  name: string
  /** Set on project-level keys; null on organization-level keys. */
  projectId: string | null
  /** Set on organization-level keys; null on project-level keys. */
  organizationId: string | null
  /** The project's name, joined in by the list endpoint; null on org keys. */
  projectName: string | null
  keyPrefix: string
  scopes: string
  expiresAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
  createdAt: string
}

export interface ApiKeyCreated extends ApiKeySummary {
  key: string
}

/**
 * The API calls, addressed to whatever `scope` names when each call is made.
 * A workflow's pages get one bound to the URL's project (`useApi`), so a call
 * made after you leave still goes to that project; everything else uses `api`.
 */
export function createApiClient(scope: () => ApiScope) {
  function withOrg(path: string): string {
    const { organizationId } = scope()
    if (!organizationId) throw new Error('No active organization selected')
    return withParam(path, 'organizationId', organizationId)
  }

  function withProject(path: string): string {
    const { projectId } = scope()
    if (!projectId) throw new Error('No active project selected')
    return withParam(path, 'projectId', projectId)
  }

  return {
    /** The org and project this client's calls name right now: what its cache keys should carry. */
    scope,

    /** An absolute URL for a stream (`fetch`/`EventSource`) under this client's project. */
    projectUrl(path: string): string {
      return `${API_BASE}${withProject(path)}`
    },

    // Project-scoped endpoints (require active project)

    listWorkflows(opts?: PaginationOptions): Promise<PaginatedResponse<WorkflowSummary>> {
      return request(withPagination(withProject('/workflows'), opts))
    },

    getWorkflowFull(id: string, versionId?: string): Promise<WorkflowFull> {
      const params = versionId ? `?version=${encodeURIComponent(versionId)}` : ''
      return request(withProject(`/workflows/${pathSegment(id)}/full${params}`))
    },

    // ── A workflow's or function's own page, one read per section ──

    getItemHead(id: string): Promise<ItemHead> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/head`))
    },

    getItemOverview(id: string): Promise<ItemOverview> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/overview`))
    },

    listItemVersions(id: string, opts?: PaginationOptions): Promise<ItemVersions> {
      return request(
        withPagination(withProject(`/workflows/${pathSegment(id)}/page/versions`), opts),
      )
    },

    listItemRuns(id: string, opts?: PaginationOptions & { failed?: boolean }): Promise<ItemRuns> {
      const path = `/workflows/${pathSegment(id)}/page/runs${opts?.failed ? '?result=failed' : ''}`
      return request(withPagination(withProject(path), opts))
    },

    listItemRunStatuses(id: string, runIds: readonly string[]): Promise<ItemRunStatus[]> {
      const ids = runIds.map(encodeURIComponent).join(',')
      return request(withProject(`/workflows/${pathSegment(id)}/page/run-statuses?ids=${ids}`))
    },

    listItemDeployments(id: string, opts?: PaginationOptions): Promise<ItemDeployments> {
      return request(
        withPagination(withProject(`/workflows/${pathSegment(id)}/page/deployments`), opts),
      )
    },

    getItemDeployment(id: string, deploymentId: string): Promise<ItemDeploymentDetail> {
      return request(
        withProject(`/workflows/${pathSegment(id)}/page/deployments/${pathSegment(deploymentId)}`),
      )
    },

    listItemLive(id: string): Promise<ItemLiveAccount[]> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/live`))
    },

    getItemRemoval(id: string): Promise<ItemRemoval> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/removal`))
    },

    getItemPlace(id: string): Promise<ItemPlace> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/place`))
    },

    getItemDeploy(id: string, versionId?: string): Promise<ItemDeploy> {
      const query = versionId ? `?version=${encodeURIComponent(versionId)}` : ''
      return request(withProject(`/workflows/${pathSegment(id)}/page/deploy${query}`))
    },

    getItemDeployAccounts(id: string): Promise<ItemDeployAccounts> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/deploy/accounts`))
    },

    /** The running deploy, or null when none is in flight. */
    getItemDeployInFlight(id: string): Promise<ItemDeployInFlight | null> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/deploy/in-flight`))
    },

    /** Null while no account is chosen. `accountId`: else the one Deploy starts on. */
    getItemDeploySettings(id: string, accountId?: string): Promise<ItemDeploySettings | null> {
      const query = accountId ? `?account=${encodeURIComponent(accountId)}` : ''
      return request(withProject(`/workflows/${pathSegment(id)}/page/deploy/settings${query}`))
    },

    /** The Deploy page's file preview: the settings sent over the account's, for the version deployed. */
    getItemDeployPreview(
      id: string,
      accountId: string,
      config: Record<string, unknown>,
      versionId?: string,
    ): Promise<{ filename: string; content: Record<string, unknown> }> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/deploy/preview`), {
        method: 'POST',
        body: JSON.stringify({ account: accountId, config, ...(versionId && { versionId }) }),
      })
    },

    listItemRunTargets(id: string): Promise<ItemRunTarget[]> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/run-targets`))
    },

    listItemCallTargets(id: string): Promise<ItemCallTarget[]> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/call-targets`))
    },

    listItemCallOptions(id: string, kind: 'workflow' | 'script'): Promise<ItemCallOption[]> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/call-options?kind=${kind}`))
    },

    getItemCallPicked(
      id: string,
      kind: 'workflow' | 'script',
      target: string,
    ): Promise<ItemCallPicked | null> {
      return request(
        withProject(
          `/workflows/${pathSegment(id)}/page/call-picked?kind=${kind}&id=${encodeURIComponent(target)}`,
        ),
      )
    },

    getItemCallInputs(
      id: string,
      kind: 'workflow' | 'script',
      target: string,
    ): Promise<ItemCallInputs | null> {
      return request(
        withProject(
          `/workflows/${pathSegment(id)}/page/call-inputs?kind=${kind}&target=${encodeURIComponent(target)}`,
        ),
      )
    },

    getItemBindings(id: string): Promise<ItemBindings> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/bindings`))
    },

    getItemTestStart(id: string): Promise<ItemTestStart> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/test-start`))
    },

    setTestDatabase(id: string, binding: string, connectionString: string): Promise<void> {
      return request(
        withProject(`/workflows/${pathSegment(id)}/test-databases/${pathSegment(binding)}`),
        { method: 'PUT', body: JSON.stringify({ connectionString }) },
      )
    },

    removeTestDatabase(id: string, binding: string): Promise<void> {
      return request(
        withProject(`/workflows/${pathSegment(id)}/test-databases/${pathSegment(binding)}`),
        { method: 'DELETE' },
      )
    },

    getItemProfileBindings(id: string): Promise<ItemProfileBinding[]> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/profile-bindings`))
    },

    getItemEnvVars(id: string): Promise<ItemEnvVars> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/env-vars`))
    },

    // ── Test sessions ──
    //
    // A session is personal: another member's is indistinguishable from one
    // that does not exist, so a 404 here needs no special handling.

    getTestSession(workflowId: string): Promise<{ session: TestSession | null }> {
      return request(withProject(`/workflows/${pathSegment(workflowId)}/test-sessions`))
    },

    /**
     * Starts one, or returns the session this user already has. Pressing
     * Start asks for this workflow's session now, so the user's sessions
     * elsewhere that would be in the way are stopped.
     */
    startTestSession(workflowId: string): Promise<StartTestSessionResponse> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/test-sessions?stopOthers=true`),
        { method: 'POST' },
      )
    },

    /**
     * Invokes the session's worker. Takes a timeout because the thing being
     * called is the user's own half-written code: a handler that never returns
     * would otherwise leave the UI waiting with no way to stop it.
     */
    triggerTestSession(
      sessionId: string,
      payload: unknown,
      options?: { timeoutMs?: number },
    ): Promise<TestSessionTriggerResponse> {
      return request(withProject(`/test-sessions/${pathSegment(sessionId)}/trigger`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload }),
        ...(options?.timeoutMs !== undefined && { signal: AbortSignal.timeout(options.timeoutMs) }),
      })
    },

    sendTestSessionEvent(
      sessionId: string,
      instanceId: string,
      event: { type: string; payload: unknown },
    ): Promise<TestSessionTriggerResponse> {
      return request(
        withProject(
          `/test-sessions/${pathSegment(sessionId)}/instances/${pathSegment(instanceId)}/events`,
        ),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(event),
        },
      )
    },

    terminateTestSessionInstance(
      sessionId: string,
      instanceId: string,
    ): Promise<TestSessionTriggerResponse> {
      return request(
        withProject(
          `/test-sessions/${pathSegment(sessionId)}/instances/${pathSegment(instanceId)}/terminate`,
        ),
        { method: 'POST' },
      )
    },

    /** Start schedule: the session fires its own schedules at their times. */
    startTestSessionSchedules(sessionId: string): Promise<{ session: TestSession }> {
      return request(withProject(`/test-sessions/${pathSegment(sessionId)}/schedules`), {
        method: 'POST',
      })
    },

    stopTestSessionSchedules(sessionId: string): Promise<{ session: TestSession }> {
      return request(withProject(`/test-sessions/${pathSegment(sessionId)}/schedules`), {
        method: 'DELETE',
      })
    },

    stopTestSession(sessionId: string): Promise<{ status: string }> {
      return request(withProject(`/test-sessions/${pathSegment(sessionId)}`), {
        method: 'DELETE',
      })
    },

    /** Provider capabilities: handler kinds, queue rules, schedules, binding kinds. */
    getProviders(): Promise<{ providers: ProviderCapabilities[] }> {
      return request('/providers')
    },

    /** The nodes the version places (else the latest save). */
    getItemPlacedNodes(id: string, versionId?: string): Promise<ItemPlacedNodes> {
      const query = versionId ? `?version=${encodeURIComponent(versionId)}` : ''
      return request(withProject(`/workflows/${pathSegment(id)}/page/nodes/placed${query}`))
    },

    /** Every node the item may add. */
    getItemNodes(id: string): Promise<ItemNodes> {
      return request(withProject(`/workflows/${pathSegment(id)}/page/nodes`))
    },

    /** The templates of the types named, by type and provider. */
    getItemNodeTemplates(
      id: string,
      types: readonly string[],
    ): Promise<Record<string, Record<string, string>>> {
      const query = `?types=${encodeURIComponent(types.join(','))}`
      return request(withProject(`/workflows/${pathSegment(id)}/page/nodes/templates${query}`))
    },

    /** `known`: the stamp of the version already held, whose graph hash is not sent again. */
    getItemCodeChanges(id: string, known?: string): Promise<ItemCodeChanges> {
      const query = known ? `?known=${encodeURIComponent(known)}` : ''
      return request(withProject(`/workflows/${pathSegment(id)}/page/code/changes${query}`))
    },

    /** One version's graph. */
    getItemGraph(id: string, versionId: string): Promise<unknown> {
      return request(
        withProject(`/workflows/${pathSegment(id)}/page/code/graph/${pathSegment(versionId)}`),
      )
    },

    getWorkflowSource(id: string, versionId?: string): Promise<WorkflowSource> {
      const params = versionId ? `?versionId=${encodeURIComponent(versionId)}` : ''
      return request(withProject(`/workflows/${pathSegment(id)}/source${params}`))
    },

    getWorkflowLibraryModules(id: string, slugs: readonly string[]): Promise<EditorLibraryModules> {
      const query = `?slugs=${slugs.map(encodeURIComponent).join(',')}`
      return request(withProject(`/workflows/${pathSegment(id)}/source/modules${query}`))
    },

    getProjectFile(id: string, path: string): Promise<ProjectFileContent> {
      return request(withProject(`/workflows/${pathSegment(id)}/files/${encodeProjectPath(path)}`))
    },

    /** Creates or replaces a file under the given precondition. */
    putProjectFile(
      id: string,
      path: string,
      source: string,
      precondition: WritePrecondition,
    ): Promise<ProjectFileSummary> {
      const header: Record<string, string> =
        'ifMatch' in precondition
          ? { 'If-Match': `"${precondition.ifMatch}"` }
          : { 'If-None-Match': '*' }
      return projectFileRequest(
        withProject(`/workflows/${pathSegment(id)}/files/${encodeProjectPath(path)}`),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...header },
          body: JSON.stringify({ source }),
        },
      )
    },

    /** What converting the annotation file would produce, without writing anything. */
    previewHandlerConversion(id: string): Promise<HandlerConversionPreview> {
      return request(withProject(`/workflows/${pathSegment(id)}/project/convert-handlers`))
    },

    /** Splits handlers.ts (or the legacy trigger-code setting) into handler modules, atomically on the server. */
    convertHandlers(id: string, ifMatch?: string): Promise<HandlerConversionResult> {
      return projectFileRequest(
        withProject(`/workflows/${pathSegment(id)}/project/convert-handlers`),
        {
          method: 'POST',
          headers: ifMatch ? { 'If-Match': `"${ifMatch}"` } : {},
        },
      )
    },

    /** Always conditional: a delete must name the version it read. */
    deleteProjectFile(id: string, path: string, ifMatch: string): Promise<void> {
      return projectFileRequest(
        withProject(`/workflows/${pathSegment(id)}/files/${encodeProjectPath(path)}`),
        {
          method: 'DELETE',
          headers: { 'If-Match': `"${ifMatch}"` },
        },
      )
    },

    createWorkflow(data: {
      name: string
      description?: string
      kind?: 'workflow' | 'script'
      /** Else the project's first workspace. */
      workspaceId?: string
    }): Promise<WorkflowSummary> {
      return request(withProject('/workflows'), { method: 'POST', body: JSON.stringify(data) })
    },

    updateWorkflow(
      id: string,
      data: {
        name?: string
        description?: string
        envVars?: { name: string; value: string; isSecret?: boolean }[]
        /** The `envVars` text as it was read: the write is refused (409) if they have changed since. */
        envVarsBase?: string
        deployConfig?: DeployConfig
      },
    ): Promise<WorkflowSummary> {
      return request(withProject(`/workflows/${pathSegment(id)}`), {
        method: 'PATCH',
        body: JSON.stringify(data),
      })
    },

    deleteWorkflow(id: string): Promise<void> {
      return request(withProject(`/workflows/${pathSegment(id)}`), { method: 'DELETE' })
    },

    getVersion(workflowId: string, versionId: string): Promise<WorkflowVersion> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/versions/${pathSegment(versionId)}`),
      )
    },

    /**
     * Saves `ir` as the current version. With `baseGraphHash` (the loaded
     * `WorkflowFull.graphHash`, or the last save's) the server refuses with a
     * `VersionConflictError` when the graph moved meanwhile, writing nothing.
     */
    createVersion(
      workflowId: string,
      data: { ir: unknown; baseGraphHash?: string; replaceEntries?: string[] },
    ): Promise<SavedVersion> {
      return versionRequest(withProject(`/workflows/${pathSegment(workflowId)}/versions`), {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },

    /** What a save of this trigger and these entry-file changes would do to how runs start. Writes nothing. */
    previewTriggerSave(
      workflowId: string,
      body: { trigger: WorkflowTrigger | null; files: { path: string; source: string | null }[] },
    ): Promise<{ notices: TriggerSaveNotice[] }> {
      return request(withProject(`/workflows/${pathSegment(workflowId)}/versions/entry-preview`), {
        method: 'POST',
        body: JSON.stringify(body),
      })
    },

    /** Snapshots the live project files into the current version; a workflow with no version answers 404. */
    commitVersion(workflowId: string): Promise<SavedVersion> {
      return versionRequest(withProject(`/workflows/${pathSegment(workflowId)}/versions/commit`), {
        method: 'POST',
      })
    },

    /** Answers the version as written, without its graph. */
    lockVersion(
      workflowId: string,
      versionId: string,
      locked: boolean,
    ): Promise<Omit<WorkflowVersion, 'ir' | 'createdByName'>> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/versions/${pathSegment(versionId)}`),
        {
          method: 'PATCH',
          body: JSON.stringify({ locked }),
        },
      )
    },

    revertToVersion(workflowId: string, versionId: string): Promise<SavedVersion> {
      return request(
        withProject(
          `/workflows/${pathSegment(workflowId)}/versions/${pathSegment(versionId)}/revert`,
        ),
        {
          method: 'POST',
        },
      )
    },

    deleteVersion(workflowId: string, versionId: string): Promise<void> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/versions/${pathSegment(versionId)}`),
        {
          method: 'DELETE',
        },
      )
    },

    // Org-scoped endpoints (require active organization)

    listConnections(opts?: PaginationOptions): Promise<PaginatedResponse<ConnectionSummary>> {
      return request(withPagination(withOrg('/connections'), opts))
    },

    createConnection(data: {
      name: string
      provider: string
      credentials: Record<string, string>
    }): Promise<ConnectionSummary> {
      return request(withOrg('/connections'), { method: 'POST', body: JSON.stringify(data) })
    },

    putDeployConfig(
      workflowId: string,
      connectionId: string,
      config: Record<string, unknown>,
    ): Promise<{ config: Record<string, unknown>; provider: string }> {
      return request(
        withProject(
          `/workflows/${pathSegment(workflowId)}/deploy-config/${pathSegment(connectionId)}`,
        ),
        { method: 'PUT', body: JSON.stringify({ config }) },
      )
    },

    listAllDeployments(opts?: PaginationOptions): Promise<PaginatedResponse<DeploymentSummary>> {
      return request(withPagination(withProject('/deployments'), opts))
    },

    /** A workflow's runs, newest first; with `failed`, only those that failed. */
    listWorkflowRuns(
      workflowId: string,
      opts?: PaginationOptions & { failed?: boolean },
    ): Promise<PaginatedResponse<RunSummary>> {
      const path = `/workflows/${pathSegment(workflowId)}/runs${opts?.failed ? '?result=failed' : ''}`
      return request(withPagination(withProject(path), opts))
    },

    /** Everything a run's page opens on. */
    getRunPage(workflowId: string, runId: string): Promise<RunPage> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/page/runs/${pathSegment(runId)}`),
      )
    },

    /** What moves on a run's page, while its stream is not carrying it. */
    getRunPageState(workflowId: string, runId: string): Promise<RunPageState> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/page/runs/${pathSegment(runId)}/state`),
      )
    },

    /** A step selected on a run's page: its output and tries. */
    getRunPageStep(workflowId: string, runId: string, stepId: string): Promise<RunStepExtras> {
      return request(
        withProject(
          `/workflows/${pathSegment(workflowId)}/page/runs/${pathSegment(runId)}/steps/${pathSegment(stepId)}`,
        ),
      )
    },

    /** The payload a run was started with, as its page shows it. */
    getRunPagePayload(workflowId: string, runId: string): Promise<{ params: unknown }> {
      return request(
        withProject(
          `/workflows/${pathSegment(workflowId)}/page/runs/${pathSegment(runId)}/payload`,
        ),
      )
    },

    getWorkflowRunSteps(workflowId: string, runId: string): Promise<RunStepsResponse> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/runs/${pathSegment(runId)}/steps`),
      )
    },

    /**
     * Starts the run again with its payload, on the account it ran on. A
     * function's run is a call: the answer is the new call's, with its `runId`.
     */
    runWorkflowAgain(
      workflowId: string,
      runId: string,
      connectionId: string,
    ): Promise<RunSummary | FunctionCallResponse | { ok: true }> {
      return request(
        withProject(`/workflows/${pathSegment(workflowId)}/runs/${pathSegment(runId)}/run-again`),
        { method: 'POST', body: JSON.stringify({ connectionId }) },
      )
    },

    controlWorkflowRun(
      workflowId: string,
      runId: string,
      action: 'pause' | 'resume' | 'terminate',
    ): Promise<RunSummary> {
      return request(
        withProject(
          `/workflows/${pathSegment(workflowId)}/runs/${pathSegment(runId)}/${pathSegment(action)}`,
        ),
        {
          method: 'POST',
        },
      )
    },

    /** Asks a running deploy to stop before it uploads; 409 once it can't. */
    cancelDeployment(workflowId: string, deploymentId: string): Promise<{ status: 'cancelling' }> {
      return request(
        withProject(
          `/workflows/${pathSegment(workflowId)}/deployments/${pathSegment(deploymentId)}/cancel`,
        ),
        { method: 'POST' },
      )
    },

    /** `forget`: record it as down even if the account can't be reached; its worker is left there. */
    takedownDeployment(
      workflowId: string,
      connectionId: string,
      forget = false,
    ): Promise<{ success: boolean; error?: string; left?: boolean }> {
      return request(withProject(`/workflows/${pathSegment(workflowId)}/takedown`), {
        method: 'POST',
        body: JSON.stringify(forget ? { connectionId, forget } : { connectionId }),
      })
    },

    verifyCredentials(
      provider: string,
      credentials: Record<string, string>,
    ): Promise<{ valid: boolean; accounts: { id: string; name: string }[] }> {
      return request(withOrg('/connections/verify-token'), {
        method: 'POST',
        body: JSON.stringify({ provider, credentials }),
      })
    },

    /**
     * Starts a run: the run, or a call when the workflow's own handler started
     * none. The built-in send-event body sends its event instead: `{ ok: true }`.
     */
    triggerWorkflow(
      workflowId: string,
      data: { connectionId: string; params?: unknown },
    ): Promise<{ id: string; instanceId: string; status: string } | { ok: true }> {
      return request(withProject(`/workflows/${pathSegment(workflowId)}/trigger`), {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },

    /** Calls a live function (24i); recorded as a run. */
    callFunction(
      workflowId: string,
      data: { connectionId: string; body: string },
    ): Promise<FunctionCallResponse> {
      return request(withProject(`/workflows/${pathSegment(workflowId)}/call`), {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },

    listApiKeys(
      opts?: PaginationOptions & { projectId?: string },
    ): Promise<PaginatedResponse<ApiKeySummary>> {
      const base = withOrg('/api-keys')
      const url = opts?.projectId ? `${base}&projectId=${encodeURIComponent(opts.projectId)}` : base
      return request(withPagination(url, opts))
    },

    createApiKey(data: {
      name: string
      /** With a projectId the key is project-level; without, organization-level. */
      projectId?: string
      scopes: string[]
      expiresAt?: string | null
    }): Promise<ApiKeyCreated> {
      return request(withOrg('/api-keys'), { method: 'POST', body: JSON.stringify(data) })
    },

    revokeApiKey(id: string): Promise<ApiKeySummary> {
      return request(withOrg(`/api-keys/${pathSegment(id)}`), { method: 'DELETE' })
    },

    // Projects (org-scoped)

    listProjects(opts?: PaginationOptions): Promise<PaginatedResponse<ProjectSummary>> {
      return request(withPagination(withOrg('/projects'), opts))
    },

    createProject(data: {
      name: string
      slug: string
      description?: string
    }): Promise<ProjectSummary> {
      return request(withOrg('/projects'), { method: 'POST', body: JSON.stringify(data) })
    },

    updateProject(
      id: string,
      data: { name?: string; description?: string },
    ): Promise<ProjectSummary> {
      return request(withOrg(`/projects/${pathSegment(id)}`), {
        method: 'PATCH',
        body: JSON.stringify(data),
      })
    },

    deleteProject(id: string): Promise<void> {
      return request(withOrg(`/projects/${pathSegment(id)}`), { method: 'DELETE' })
    },
  }
}

export interface ProjectSummary {
  id: string
  organizationId: string
  name: string
  slug: string
  description?: string | null
  createdAt: string
  updatedAt: string
}

export type ApiClient = ReturnType<typeof createApiClient>

export const api = createApiClient(storeScope)

export function projectUrl(path: string): string {
  return api.projectUrl(path)
}
