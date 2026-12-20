import type { ArtifactIR, HttpMethod } from '@awaitstep/ir'
// Type-only circular reference (manifest.ts imports GeneratedBundle) — erased
// at runtime, legal in TS.
import type { StepManifest } from './manifest.js'
/**
 * @deprecated Single-file shape kept for legacy call sites and tests — the
 * provider contract now produces a {@link GeneratedBundle}. Wrap with
 * `toBundle()` (bundle.ts) where a bundle is required.
 */
export interface GeneratedArtifact {
  filename: string
  source: string
  compiled?: string
}

/**
 * What a file in the workspace is for.
 *
 * - `entry` / `module`: code the deployer compiles and bundles.
 * - `handlers`: the project's `handlers.ts` — `@fetch`/`@queue`/`@scheduled`
 *   annotations codegen compiles into the entry; never shipped as a module.
 * - `config` / `meta`: root toolchain inputs (tsconfig, package.json) the
 *   deployer reads but never writes verbatim.
 * - `asset`: written to the deploy as-is.
 * - `source`: the code workspace's own, not a bundle role — a step node's
 *   body shown as `steps/<id>.ts`, a view of the IR that is never stored
 *   and never bundled.
 */
export type GeneratedFileRole =
  'entry' | 'module' | 'handlers' | 'config' | 'meta' | 'asset' | 'source'

export interface GeneratedFile {
  /** Bundle-relative path, e.g. `worker.ts` or `src/nodes/fetch_data.ts`. */
  path: string
  source: string
  /** Transpiled JavaScript, populated by the deploy pipeline before upload. */
  compiled?: string
  role: GeneratedFileRole
  /** For a module the entry imports: the default-import binding (`$fetch_user`). */
  binding?: string
}

/**
 * The full output of a generation: one entry plus any module/config/meta
 * files. Single-file today; per-node module extraction lands on top of this
 * shape without another contract change.
 */
export interface GeneratedBundle {
  /** Path of the entry file within {@link files}. */
  entry: string
  /**
   * The file a reader should open first, when it is not the deploy entry
   * (a workflow bundle's portable definition). Defaults to {@link entry}.
   */
  primary?: string
  files: GeneratedFile[]
  /** Node → step identity map, populated by workflow bundle generation. */
  manifest?: StepManifest
  /**
   * The library modules folded in under `modules/<slug>/`, which the deploy
   * manifest maps as `#modules/<slug>`. Set by whoever folded them; a
   * workflow's own files under `modules/` never count.
   */
  libraryModules?: string[]
  /**
   * The class the provider entry exports as the workflow's entrypoint, when
   * it has one (a workflow bundle on a provider that runs a class). The deploy
   * config binds this name; nothing reads it back out of the source.
   */
  entryClass?: string
  /**
   * The bundle carries a run tracker: the part of a deployed workflow that follows its runs and delivers
   * them to the app. The deploy config binds whatever that needs on the provider. Carried whether or not
   * the runs have anywhere to report.
   */
  runTracker?: boolean
}

export const DIAGNOSTIC_SOURCES = [
  'ir',
  'provider',
  'compile',
  'import',
  'env',
  'library',
  'node',
] as const

/**
 * Where a diagnostic came from, so a client can route it to the right place.
 *
 * Lives here rather than in the API because three copies of it existed —
 * the API's prepare, the web client and the IDE's problem list — and the
 * data crosses between them as JSON, so a new source added to one of them
 * left the others silently wrong.
 *
 * - `ir` — the workflow itself: schema, a cycle, a bundle that cannot be built
 * - `provider` — a node this provider cannot deploy
 * - `compile` — a file that does not parse
 * - `import` — an `#app/` specifier with no file behind it
 * - `env` — a variable with no value to resolve at deploy
 * - `library` — a library module or custom node the bundle cannot use as it is
 * - `node` — a node with no code to generate: a marketplace node not installed
 */
export type DiagnosticSource = (typeof DIAGNOSTIC_SOURCES)[number]

/** One finding about a workflow, from whichever check produced it. */
export interface SourceDiagnostic {
  source: DiagnosticSource
  message: string
  /** The node the issue belongs to, when it is about one. */
  nodeId?: string
  /** The bundle file, for diagnostics about a file. */
  path?: string
  /** A finding that doesn't stop a build on its own (a required field left empty); unset is an error. */
  severity?: 'warning'
}

export interface ProviderConfig {
  provider: string
  credentials: Record<string, string>
  /**
   * What else generation is told. `testSession: true`: the code is built to
   * run in a test session, not to be deployed; a provider whose test runs
   * need something of the code that a deploy's do not adds it.
   */
  options?: Record<string, unknown>
  envVars?: Record<string, { value: string; isSecret: boolean }>
}

/**
 * A call node's AwaitStep target as it is live on the account a deploy goes
 * to: its newest successful deploy there. The API resolves it at deploy and
 * hands it to the provider in `ProviderConfig.options.callTargets`, keyed by
 * the target's id.
 */
export interface ResolvedCallTarget {
  /** Its name on AwaitStep, for what a refusal says. */
  name?: string
  /** What it is deployed as (a Cloudflare Worker's name). */
  serviceName: string
  /** The provider's name for its workflow (a Cloudflare workflow's name). Absent for a function. */
  deployedName?: string
  /** The class its entry exports, as that deploy recorded it. Absent for a function. */
  entryClass?: string
}

/** The picked call targets a deploy resolved, by target id. */
export type ResolvedCallTargets = Readonly<Record<string, ResolvedCallTarget>>

export interface DeployResult {
  success: boolean
  deploymentId: string
  /**
   * The workflow's name as this deploy gave it to the provider, which its runs
   * are found under (the provider applies its own naming rule to it, as at
   * deploy). Absent for a function.
   */
  deployedName?: string
  /**
   * The class the deployed entry exports, as the bundle stated it. A caller's
   * deploy binds that class, so it never works one out from a display name,
   * which a rename changes. Absent for a function.
   */
  entryClass?: string
  url?: string
  dashboardUrl?: string
  error?: string
  /** What went out but deserves a look, in the provider's words. Only of a deploy that succeeded. */
  warnings?: string[]
  /** Queues the deploy detached its Worker from: ones it used to handle and no longer names. For the audit log. */
  detachedQueues?: string[]
  /** It stopped because it was cancelled, before anything reached the provider. */
  cancelled?: boolean
  /**
   * The provider turned it away for capacity: nothing is wrong with the
   * workflow, and the same deploy can be tried again. Answered 429.
   */
  busy?: boolean
  /**
   * The provider will not take what was asked (a limit reached, a setting it
   * does not offer): nothing broke, and the same deploy would be turned away
   * again until the request changes. Answered 422.
   */
  refused?: boolean
}

/** One progress report from a running deploy. */
export interface DeployProgressEvent {
  /** The provider's stage word; `UPLOADING` marks the point past which it can't be cancelled. */
  stage: string
  message: string
  progress: number
}

/** How one deploy runs: where it reports progress, and how it is stopped. */
export interface DeployRunOptions {
  /**
   * The id of the record the host keeps for this deploy, when it keeps one:
   * a provider that stores what it deploys can key it by this, so the host's
   * record and the provider's are found by one id.
   */
  deploymentId?: string
  onProgress?: (progress: DeployProgressEvent) => void
  /**
   * Aborted when the deploy is cancelled. The provider stops what it is
   * running (child processes, a sandbox) and returns `{ cancelled: true }`.
   */
  signal?: AbortSignal
  /**
   * Asked once, right before the provider is handed the build. `false` means
   * a cancel got there first: nothing is uploaded and the deploy ends
   * cancelled. Past a `true`, the deploy is no longer cancellable.
   */
  beforeUpload?: () => Promise<boolean>
}

export interface LocalDevSession {
  port: number
  url: string
  pid: number
  /** Bindings the local runtime cannot emulate; the session still starts. */
  warnings?: string[]
}

/** One line of output from a worker process — local dev or a test session. */
export interface ProcessLogEntry {
  timestamp: number
  stream: 'stdout' | 'stderr'
  text: string
}

export interface LocalDevOptions {
  workflowId: string
  workflowName: string
  /**
   * Discriminator for the deploy artifact. Defaults to `'workflow'`. Scripts
   * are fetch-only Workers (no `WorkflowEntrypoint` class) and need a
   * different wrangler config (no primary `workflows[0]` entry).
   */
  kind?: 'workflow' | 'script'
  vars?: Record<string, string>
  secrets?: Record<string, string>
  dependencies?: Record<string, string>
  /**
   * The workflow IR, when available. Lets providers derive bindings from
   * declarations (authoritative) instead of regex-scanning generated source —
   * keeping local dev consistent with the deploy path.
   */
  ir?: ArtifactIR
  /** Told of the process group local dev starts and stops. */
  processGroups?: ProcessGroupWatcher
}

/**
 * Told when a host process group is started and when it is stopped: local
 * dev and Node test sessions run detached, as their own groups, and outlive
 * the process that started them unless someone stops them. `started` comes
 * right after the spawn, before the process is ready, so a watcher in another
 * process can stop a group whose start never finished.
 */
export interface ProcessGroupWatcher {
  started(pid: number): void
  stopped(pid: number): void
}

export type WorkflowStatus =
  'queued' | 'running' | 'paused' | 'errored' | 'terminated' | 'complete' | 'waiting' | 'unknown'

/**
 * The kinds of step record a run has ('do' = plain step; `inline` = code of the
 * run's body that is not a step, an inline node).
 */
export type RunStepDetailKind = 'do' | 'sleep' | 'waitForEvent' | 'rollback' | 'inline' | 'block'

export type RunStepDetailStatus = 'running' | 'waiting' | 'complete' | 'errored'

/** One step occurrence within a run. */
export interface RunStepDetail {
  /** The durable-step label (joins to StepManifest.steps[].stepName). */
  name: string
  kind: RunStepDetailKind
  /** 1-based occurrence per (name, kind), in provider report order. */
  index: number
  status: RunStepDetailStatus
  start?: string
  end?: string
  attemptCount: number
  error?: { name: string; message: string }
  /** What the step returned, when it finished and the provider reports it. */
  output?: unknown
  /** Each try of the step, oldest first: when it ran and why it failed. */
  attempts?: RunStepAttempt[]
}

/** One try of a durable step. */
export interface RunStepAttempt {
  /** Which try this is, from 1, when the list may not begin at the first: only a step's last tries are kept. */
  number?: number
  start?: string
  end?: string
  error?: { name: string; message: string }
}

export type DeploymentConfigUiWidget =
  | 'text'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'select'
  | 'array'
  | 'array-of-objects'
  /** A list of schedules: a cron expression each, with its timezone and params. */
  | 'schedules'

export interface DeploymentConfigUiFieldOption {
  value: string
  label: string
}

/**
 * Predicate for conditionally showing a UI field based on another field's value.
 * Resolved against the live config object — when the field at `path` is truthy
 * (boolean true, non-empty object/array, non-zero number), the gated field renders.
 */
export interface DeploymentConfigUiVisibility {
  path: string
  truthy: true
}

export interface DeploymentConfigUiField {
  path: string
  label?: string
  help?: string
  placeholder?: string
  widget?: DeploymentConfigUiWidget
  options?: DeploymentConfigUiFieldOption[]
  /** Hide this field unless the visibility predicate is satisfied. */
  visibleWhen?: DeploymentConfigUiVisibility
  /**
   * For boolean-toggle parents whose schema preprocess maps `true → full object`
   * (e.g. observability, placement): the canonical object form. When a nested
   * sub-field is edited while the parent is still a bare boolean, the form
   * materializes the parent using this object before applying the leaf change,
   * preserving sub-defaults that the user hasn't touched.
   */
  defaultObject?: Record<string, unknown>
  /**
   * For the same boolean-toggle parents: the object `false` is stored as.
   * A value matching it reads as off, so the switch shows what was saved.
   */
  offObject?: Record<string, unknown>
  /**
   * When true, the field renders inside a collapsed "Show advanced" disclosure
   * at the bottom of its group. Use for settings that are valid but rarely
   * needed (e.g. Logpush, which has no effect without an out-of-band
   * destination configured at the account level).
   */
  advanced?: boolean
  /**
   * A short name for the field in its group's one-line summary on Deploy
   * ("Logs" → "Logs on"). Fields without one are left out of the summary.
   */
  summaryLabel?: string
}

export interface DeploymentConfigUiGroup {
  title: string
  description?: string
  fields: DeploymentConfigUiField[]
}

export interface DeploymentConfigUiSchema {
  groups: DeploymentConfigUiGroup[]
}

export interface DeploymentConfigValidator {
  safeParse(data: unknown): { success: true; data: unknown } | { success: false; error: unknown }
  parse(data: unknown): unknown
}

export interface DeploymentConfigPreview {
  filename: string
  content: Record<string, unknown>
}

/** A call to the tracker of one run, in the deploy that runs it. */
export interface RunFlushRequest {
  /** Where that deploy answers. */
  url: string
  instanceId: string
  /** The deploy's report token: what the call is signed with. */
  token: string
}

/** One run, to a provider whose own runtime tracks it (`WorkflowProvider.tracksRuns`). */
export interface OwnRunRef {
  organizationId: string
  workflowId: string
  instanceId: string
}

/** One call of a deployed function (24i): a POST of `body` to its URL. */
export interface FunctionCallRequest {
  /** The deployment's URL, as the deploy recorded it. */
  url: string
  /** Sent as is: text, or the bytes a caller sent. */
  body: string | Uint8Array
  /** The body's `content-type`; `application/json` when left out. */
  contentType?: string
  /** Sent along with it (a run's `X-AwaitStep-Instance-Id`). */
  headers?: Record<string, string>
  /** The method its Trigger node listens on; POST when left out. GET and DELETE send no body. */
  method?: HttpMethod
}

/**
 * The function's answer, or why there is none: `refused` when its URL isn't
 * one the provider will call from the server, `failed` when the call didn't
 * get an answer (timeout, network).
 */
export type FunctionCallResult =
  | {
      ok: true
      status: number
      statusText: string
      durationMs: number
      contentType: string | null
      /** The answer as text, for the run and the dashboard. */
      body: string
      /** The answer as it came, for a caller it is passed on to unchanged. */
      bytes: Uint8Array
      /** Where a redirect points (redirects are answered, never followed). */
      location: string | null
      /** The body was longer than the provider reads; `body` is its start. */
      truncated: boolean
    }
  | { ok: false; kind: 'refused' | 'failed'; reason: string }

/**
 * `POST /workflows/:id/call`'s answer: the function's response, or why none
 * came (no answer in time, unreachable), with the run the call was recorded
 * as. A URL it won't call is a 400 instead, and records nothing.
 */
export type FunctionCallResponse = (
  | Omit<Extract<FunctionCallResult, { ok: true }>, 'bytes' | 'location'>
  | { ok: false; reason: string }
) & { runId: string }

/** `GET /workflows/:id/deploy-config/:connectionId`: the settings Deploy starts from. */
export interface DeployConfigResponse {
  /** The stored settings for this workflow on this account, else the provider's defaults. */
  config: Record<string, unknown>
  /** The provider's defaults: what "Default" and Reset to defaults compare against. */
  defaults: Record<string, unknown>
  provider: string
  preview: DeploymentConfigPreview
  uiSchema?: DeploymentConfigUiSchema
}

/** Deploy's settings for the account chosen: `GET /workflows/:id/page/deploy/settings`. */
export interface ItemDeploySettings extends Pick<
  DeployConfigResponse,
  'config' | 'defaults' | 'uiSchema'
> {
  accountId: string
  /**
   * The settings the deploy live on the account went out with, which the page
   * lists its changes against; null with none live there (or none it can read).
   * A deploy's own settings can differ from the ones saved for the account.
   */
  live: Record<string, unknown> | null
  /** The generated file's name; its content is asked for when the preview opens. */
  previewFilename: string
}
