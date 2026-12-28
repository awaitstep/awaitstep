import type { RetryBackoff, StepConfig } from '@awaitstep/sdk'
import type { ScheduleEntry } from './schedule/entry.js'
import type { TriggerInput } from './trigger/inputs.js'

export type NodeId = string
export type EdgeId = string

// Step configuration is part of the workflow primitive: `@awaitstep/sdk` owns
// the definition and the IR re-exports it, so codegen, the SDK types and the
// deploy config share one shape.
export type { RetryBackoff, RetryConfig, StepConfig } from '@awaitstep/sdk'

export interface Position {
  x: number
  y: number
}

/**
 * Canonical list of builtin node types — the single source of truth:
 * `BuiltinNodeType` is derived from it (so the two can never drift), and the
 * Set form drives every "is this type builtin?" check; provider codegen must
 * use it instead of maintaining local copies.
 */
export const BUILTIN_NODE_TYPE_LIST = [
  'step',
  'sleep',
  'sleep_until',
  'branch',
  'parallel',
  'http_request',
  'wait_for_event',
  'try_catch',
  'loop',
  'break',
  'sub_workflow',
  'sub_script',
] as const

export type BuiltinNodeType = (typeof BUILTIN_NODE_TYPE_LIST)[number]

export const BUILTIN_NODE_TYPES: ReadonlySet<string> = new Set(BUILTIN_NODE_TYPE_LIST)

export function isBuiltinNodeType(type: string): type is BuiltinNodeType {
  return BUILTIN_NODE_TYPES.has(type)
}

export type NodeType = BuiltinNodeType | (string & {})

export interface BranchCondition {
  label: string
  condition: string
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export type LoopType = 'forEach' | 'while' | 'times'

// ── Typed node data ──
// These describe the authored contract for each builtin's `data` object.
// Stored workflows predate per-type validation, so every field is optional and
// readers must keep coercing defensively (`?? fallback`); schema-level
// acceptance stays lenient (see schema.ts) and strict checks are collected by
// validateNodeData rather than enforced at parse time.

/**
 * The fields carried by every node kind a function's response can include:
 * whether it is included (`export`), and the key it comes back under
 * (`exportAs`). Absent means "whatever the kind defaults to" — a step and an
 * HTTP call are opt-in, a sub-workflow and a sub-script opt-out.
 */
export interface ExportableNodeData {
  /** Include this node's value in a function's response, overriding the kind's default. */
  export?: boolean
  /** Response key. Defaults to the node's variable name. */
  exportAs?: string
}

export interface StepNodeData extends ExportableNodeData {
  /** Arbitrary TypeScript executed inside `step.do` (or inline when `inline`). */
  code?: string
  /** Emit raw code with no `step.do` wrapper — not durable, not billed as a step. */
  inline?: boolean
  retryLimit?: number
  retryDelay?: string
  backoff?: RetryBackoff
  timeout?: string
}

export type SleepNodeData = {
  /** Duration string ("10 seconds") or milliseconds. */
  duration?: string | number
}

export type SleepUntilNodeData = {
  /** ISO 8601 timestamp. */
  timestamp?: string
}

export type BranchNodeData = {
  /**
   * Ordered branch arms; each `label` links to the outgoing edge with the same
   * label. An empty `condition` on the last arm is the else branch.
   */
  branches?: BranchCondition[]
}

/** No declared fields — parallel fan-out is edge-driven. */
export type ParallelNodeData = Record<string, unknown>

export interface HttpRequestNodeData extends ExportableNodeData {
  method?: HttpMethod
  url?: string
  headers?: Record<string, string>
  queryParams?: Record<string, string>
  /** JS expression emitted as the request body. */
  body?: string
  retryLimit?: number
  timeout?: string
  /**
   * Run the request inside a step: retries, a timeout and, in a workflow, a
   * recorded response, so a resumed run doesn't send it again. On by default
   * in a workflow (`false` turns it off); off by default in a function, which
   * never resumes. Read it through `isDurableHttpRequest`.
   */
  durable?: boolean
}

export type WaitForEventNodeData = {
  eventType?: string
  /** Duration string ("24 hours") or milliseconds. */
  timeout?: string | number
  /** The node to run after the event arrives. */
  onEventNode?: string
  /** The node to run when the wait times out. */
  onTimeoutNode?: string
}

/** No declared fields — try/catch/finally arms are edge-label-driven. */
export type TryCatchNodeData = Record<string, unknown>

export type LoopNodeData = {
  loopType?: LoopType
  /** forEach: expression producing the collection. */
  collection?: string
  itemVar?: string
  indexVar?: string
  /** while: continue condition expression. */
  condition?: string
  /** times: iteration count (>= 1). */
  count?: number
  /** while: the iterations the loop fails after; a default when unset. */
  maxIterations?: number
}

export type BreakNodeData = {
  /** Optional guard expression; empty means break/return unconditionally. */
  condition?: string
}

/** Where a call node's target is deployed: picked on AwaitStep, or typed for Cloudflare. */
export type CallTargetSide = 'awaitstep' | 'cloudflare'

/**
 * A call node's Cloudflare settings (`params.cf`). On the Cloudflare side the
 * typed names say what is called; `binding` and `retention` apply on both.
 */
export interface CloudflareCallParams {
  /** The Worker's name, as Workers & Pages lists it. */
  scriptName?: string
  /** The Cloudflare workflow's name (Call Workflow only). */
  workflowName?: string
  /** The workflow class the Worker exports (Call Workflow only). */
  className?: string
  /** Renames the variable the generated code reaches the target through. */
  binding?: string
  /** How long Cloudflare keeps the child's run records (Call Workflow only). */
  retention?: string
}

export interface SubWorkflowNodeData extends ExportableNodeData {
  /** Where the called workflow is deployed; unset reads as `awaitstep`. */
  target?: CallTargetSide
  /** On AwaitStep: the called workflow's id. */
  workflowId?: string
  /** JS expression passed as the child's params. */
  input?: string
  /** Only literal `false` disables waiting. */
  waitForCompletion?: boolean
  timeout?: string
  /**
   * Provider-scoped settings, keyed by provider id. A provider reads only its
   * own key. Cloudflare's (`cf`) holds the typed names on the Cloudflare side,
   * and `binding` / `retention` on either.
   */
  params?: { cf?: CloudflareCallParams } & Record<string, unknown>
}

export interface SubScriptNodeData extends ExportableNodeData {
  /** Where the called function is deployed; unset reads as `awaitstep`. */
  target?: CallTargetSide
  /** On AwaitStep: the called function's id. */
  scriptId?: string
  method?: HttpMethod
  url?: string
  headers?: Record<string, string>
  body?: string
  retryLimit?: number
  timeout?: string
  /** Provider-scoped settings; Cloudflare's `cf.scriptName` names a Worker outside AwaitStep. */
  params?: { cf?: CloudflareCallParams } & Record<string, unknown>
}

/** Custom (registry) node data is validated against its NodeDefinition.configSchema. */
export type CustomNodeData = Record<string, unknown>

export interface BuiltinNodeDataMap {
  step: StepNodeData
  sleep: SleepNodeData
  sleep_until: SleepUntilNodeData
  branch: BranchNodeData
  parallel: ParallelNodeData
  http_request: HttpRequestNodeData
  wait_for_event: WaitForEventNodeData
  try_catch: TryCatchNodeData
  loop: LoopNodeData
  break: BreakNodeData
  sub_workflow: SubWorkflowNodeData
  sub_script: SubScriptNodeData
}

export interface WorkflowNode {
  id: NodeId
  type: NodeType
  name: string
  /**
   * Canvas position. Optional — code-derived workflows (SDK) have no layout;
   * renderers must fall back to auto-layout for position-less nodes.
   */
  position?: Position
  version: string
  /** Authoring provider hint; provider compatibility belongs to the node definition. */
  provider?: string
  data: Record<string, unknown>
  config?: StepConfig
}

/** A WorkflowNode narrowed to one builtin type with typed `data`. */
export type TypedWorkflowNode<T extends BuiltinNodeType> = Omit<WorkflowNode, 'type' | 'data'> & {
  type: T
  data: BuiltinNodeDataMap[T]
}

export function isBuiltinNode(
  node: WorkflowNode,
): node is TypedWorkflowNode<BuiltinNodeType> & WorkflowNode {
  return isBuiltinNodeType(node.type)
}

export function isNodeOfType<T extends BuiltinNodeType>(
  node: WorkflowNode,
  type: T,
): node is TypedWorkflowNode<T> & WorkflowNode {
  return node.type === type
}

/** Typed accessor for a builtin node's data; undefined when the type mismatches. */
export function nodeDataOf<T extends BuiltinNodeType>(
  node: WorkflowNode,
  type: T,
): BuiltinNodeDataMap[T] | undefined {
  return isNodeOfType(node, type) ? node.data : undefined
}

/** The canvas side an edge leaves its source by. */
export type EdgeExitSide = 'bottom' | 'right'
/** The canvas side an edge enters its target by. */
export type EdgeEntrySide = 'top' | 'left'

export interface Edge {
  id: EdgeId
  source: NodeId
  target: NodeId
  label?: string
  /**
   * Canvas layout only: the side the edge was drawn from, set when a person
   * picks it by dragging. Absent, the canvas works it out from where the
   * nodes sit. Code generation ignores it.
   */
  sourceSide?: EdgeExitSide
  /** Canvas layout only: the side the edge enters its target by; see `sourceSide`. */
  targetSide?: EdgeEntrySide
}

export interface WorkflowMetadata {
  name: string
  description?: string
  version: number
  createdAt: string
  updatedAt: string
}

/**
 * Declares that the workflow reads an environment variable. Declarations
 * carry metadata only — values stay in the platform's env-var store and are
 * resolved at deploy time.
 */
export interface EnvDeclaration {
  name: string
  required?: boolean
  secret?: boolean
  description?: string
}

/**
 * A resource the workflow needs from its runtime: a KV namespace, a queue, a
 * database, a service binding, … The `kind` is provider-scoped; providers own
 * the catalog and validation. `provider` scopes the requirement when a
 * workflow names a provider-only resource.
 */
export interface ResourceDeclaration {
  name: string
  kind: string
  /** Provider that owns this kind; absent for a provider-neutral resource. */
  provider?: string
  /** Provider resource id (e.g. a KV namespace id). Required by some kinds at deploy. */
  resourceId?: string
  /** Human-readable resource name, for display and provisioning flows. */
  resourceName?: string
}

/**
 * Everything beyond the node graph that a deployable workflow needs — legacy
 * trigger code, npm dependencies, env-var declarations and resources. With
 * this block present, a workflow is fully described by its IR: exports are
 * self-contained and nothing lives only in database columns.
 */
/**
 * A project-owned file deployed next to the generated code: code in any
 * folder (importable from anywhere as `#/<path>`), assets written as-is, or
 * a root config file such as `package.json`.
 */
export interface ProjectFile {
  /** Project-relative path, e.g. `config/env.ts` or `package.json`. */
  path: string
  source: string
}

export interface WorkflowRuntime {
  /**
   * The runtime this artifact targets (`cloudflare`, `inngest`, …). Absent on
   * legacy documents, where the provider is inferred from imports; a provider
   * profile sets it so authoring does not depend on a deployment connection.
   */
  provider?: string
  /**
   * @deprecated v1 annotation entry source. Retained only so old versions can
   * be converted; new projects use handler modules.
   */
  triggerCode?: string
  /** npm dependencies bundled at deploy: name → semver range. */
  dependencies?: Record<string, string>
  env?: EnvDeclaration[]
  /** Resources the workflow needs; provider-owned kinds. */
  resources?: ResourceDeclaration[]
  /** Reusable modules the user (or an agent) wrote; snapshotted per version. */
  files?: ProjectFile[]
}

/**
 * How a workflow or function is started from outside: the inputs it takes,
 * an HTTP request (absent = no HTTP start), and schedules. Not a graph node:
 * the canvas draws it above the entry node. Absent on a document whose
 * trigger was removed, or that predates it; that document starts as before
 * (the seeded `handlers/fetch.ts`).
 */
export interface WorkflowTrigger {
  inputs: TriggerInput[]
  /**
   * Absent: HTTP is off, and the worker starts nothing over HTTP. `path` is where on its address the
   * trigger answers: the root, the only place it can be for now, and the default.
   */
  http?: { method: HttpMethod; path?: '/' }
  /** When the workflow runs on its own, each with the inputs it is given. */
  schedules?: ScheduleEntry[]
}

/**
 * Current IR document version. Documents without an `irVersion` field are v1;
 * `migrateArtifact` (migrate.ts) lazily upgrades them at load time — stored
 * rows are never rewritten in place.
 */
export const IR_VERSION = 4 as const

/**
 * How the generated code writes a node's name: "Get Slack messages" is
 * `get_slack_messages` in `lowercase`, and `Get_Slack_messages` as `typed`.
 */
export type NameStyle = 'lowercase' | 'typed'

export interface WorkflowIR {
  /**
   * Discriminator for {@link ArtifactIR}. Optional for backward compatibility
   * with stored IRs that predate the script primitive — readers should treat
   * the absence of `kind` as `'workflow'`.
   */
  kind?: 'workflow'
  /** Absent on v1 documents; {@link IR_VERSION} once migrated. */
  irVersion?: typeof IR_VERSION
  /** Absent: as typed, which is how every document from before this field writes them. */
  nameStyle?: NameStyle
  metadata: WorkflowMetadata
  nodes: WorkflowNode[]
  edges: Edge[]
  entryNodeId: NodeId
  /** Absent on legacy documents — folded in from workflow columns at load. */
  runtime?: WorkflowRuntime
  trigger?: WorkflowTrigger
}

export interface ScriptIR {
  kind: 'script'
  /** Absent on v1 documents; {@link IR_VERSION} once migrated. */
  irVersion?: typeof IR_VERSION
  /** Absent: as typed, which is how every document from before this field writes them. */
  nameStyle?: NameStyle
  metadata: WorkflowMetadata
  nodes: WorkflowNode[]
  edges: Edge[]
  entryNodeId: NodeId
  /** Absent on legacy documents — folded in from workflow columns at load. */
  runtime?: WorkflowRuntime
  trigger?: WorkflowTrigger
}

export type ArtifactIR = WorkflowIR | ScriptIR

export interface ValidationError {
  path: string
  message: string
  nodeId?: NodeId
}

export type Result<T, E> = { ok: true; value: T } | { ok: false; errors: E }
