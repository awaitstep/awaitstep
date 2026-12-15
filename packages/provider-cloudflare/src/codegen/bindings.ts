import {
  callTargetProblems,
  callTargetSide,
  cloudflareCallParams,
  isCallNodeType,
  isProjectCodePath,
  pickedCallTarget,
} from '@awaitstep/ir'
import type { ArtifactIR, ValidationError, WorkflowIR } from '@awaitstep/ir'
import { subScriptBindingName } from './generators/sub-script.js'
import { subWorkflowBindingName } from './generators/sub-workflow.js'
import { extractCloudflareSource } from './provider-profile.js'

export type BindingType =
  | 'kv'
  | 'd1'
  | 'r2'
  | 'queue'
  | 'secret'
  | 'variable'
  | 'service'
  | 'ai'
  | 'vectorize'
  | 'analytics_engine'
  | 'hyperdrive'
  | 'browser'

export interface BindingRequirement {
  name: string
  type: BindingType
  source: 'declaration' | 'env-binding' | 'code-scan' | 'profile' | 'usage'
  nodeId?: string
  resourceId?: string
}

/**
 * Derives a JS identifier from a `QUEUE_*` binding name. Used by the
 * "+ Consume" snippet in the bindings panel — produces a name suitable
 * for a JS function declaration (`@queue function <name>(...)`).
 *
 * - `QUEUE_EMAILS` → `emails`
 * - `QUEUE_FOO_BAR` → `foo_bar` (keeps underscores — valid JS identifier)
 * - bare `QUEUE` → `queue`
 *
 * Note: this is NOT the final CF queue name. CF requires lowercase
 * alphanumeric + hyphens only, with no underscores. Pipe the result
 * through `toCFQueueName` for the wrangler.json `queue` field.
 */
export function deriveQueueName(bindingName: string): string {
  const stripped = bindingName.replace(/^QUEUE_?/i, '')
  return (stripped || bindingName).toLowerCase()
}

/**
 * Normalizes any input string into a Cloudflare-valid queue name.
 * CF rule (from wrangler validation): "Queue names can only contain
 * hyphens & alphanumeric lowercase letters."
 *
 * Conversion:
 * - Splits camelCase/PascalCase boundaries with hyphens
 * - Replaces underscores with hyphens
 * - Replaces any other non-`[a-z0-9-]` char with hyphens
 * - Collapses runs of hyphens
 * - Trims leading/trailing hyphens
 * - Lowercases the result
 *
 * Examples:
 * - `marktplaats_processor` → `marktplaats-processor`
 * - `marktplaatsProcessor` → `marktplaats-processor`
 * - `MARKTPLAATS_PROCESSOR` → `marktplaats-processor`
 * - `simple` → `simple`
 *
 * Used in three places that MUST agree on the same name, otherwise
 * producer and consumer wire to different CF queues:
 * - Producer derivation in `generateWranglerConfig` (`queues.producers[].queue`)
 * - Consumer entry in `generateWranglerConfig` (`queues.consumers[].queue`)
 * - Switch case label in the generated `async queue(batch, env, ctx)` handler
 */
/**
 * The queue a producer binding sends to: the one it is mapped to, else the one its name gives
 * (`QUEUE_FOO_BAR` → `foo-bar`). One rule for the wrangler config and for the check that a Worker does
 * not consume what it sends.
 */
export function producerQueueName(binding: { name: string; resourceId?: string }): string {
  return binding.resourceId ?? toCFQueueName(deriveQueueName(binding.name))
}

/**
 * The queues a Worker both consumes and can send to. A handler that sends what it was given back to its
 * own queue starts itself again without end, and nothing on Cloudflare stops it.
 */
export function selfFedQueues(
  bindings: ReadonlyArray<{ name: string; type: string; resourceId?: string }>,
  consumers: ReadonlyArray<{ queue: string }>,
): string[] {
  const consumed = new Set(consumers.map((c) => c.queue))
  const produced = bindings.filter((b) => b.type === 'queue').map(producerQueueName)
  return [...new Set(produced.filter((queue) => consumed.has(queue)))]
}

/** What a deploy says about a queue the Worker consumes and can send to. */
export const selfFedQueueWarning = (queue: string) =>
  `The handler for the queue "${queue}" can also send to it. If it sends every message back, it runs without end: make sure it stops.`

export function toCFQueueName(input: string): string {
  if (!input) return ''
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const BINDING_PATTERNS: Array<{ pattern: RegExp; type: BindingType }> = [
  { pattern: /env\.(KV\w*)/g, type: 'kv' },
  { pattern: /env\.(DB\w*)/g, type: 'd1' },
  { pattern: /env\.(BUCKET\w*)/g, type: 'r2' },
  { pattern: /env\.(QUEUE\w*)/g, type: 'queue' },
  { pattern: /env\.(AI(?:_\w+)?)(?=[.\s,;)\]}]|$)/g, type: 'ai' },
  { pattern: /env\.(VECTORIZE\w*)/g, type: 'vectorize' },
  { pattern: /env\.(ANALYTICS\w*)/g, type: 'analytics_engine' },
  { pattern: /env\.(HYPERDRIVE\w*)/g, type: 'hyperdrive' },
  { pattern: /env\.(BROWSER)/g, type: 'browser' },
  { pattern: /env\.(SERVICE\w*)/g, type: 'service' },
]

function detectProfileBindings(ir: WorkflowIR): BindingRequirement[] {
  const sources: Array<{ source: string; nodeId?: string }> = []
  for (const node of ir.nodes) {
    if (typeof node.data.code === 'string') {
      sources.push({ source: node.data.code, nodeId: node.id })
    }
  }
  if (ir.runtime?.triggerCode) sources.push({ source: ir.runtime.triggerCode })
  for (const file of ir.runtime?.files ?? []) {
    if (isProjectCodePath(file.path)) sources.push({ source: file.source })
  }

  const out = new Map<string, BindingRequirement>()
  for (const source of sources) {
    const extracted = extractCloudflareSource(source.source)
    for (const binding of extracted.profile?.bindings ?? []) {
      if (binding.kind === 'workflow') continue
      out.set(binding.name, {
        name: binding.name,
        type: binding.kind,
        source: 'profile',
        ...(binding.resourceName && { resourceId: binding.resourceName }),
      })
    }
    for (const binding of extracted.usage) {
      if (binding.kind === 'workflow' || out.get(binding.name)?.source === 'profile') continue
      out.set(binding.name, {
        name: binding.name,
        type: binding.kind,
        source: 'usage',
      })
    }
  }
  return [...out.values()]
}

export function detectBindings(
  ir: WorkflowIR,
  envBindings?: Array<{ name: string; type: string }>,
): BindingRequirement[] {
  const profileBindings = detectProfileBindings(ir)
  // Declared resources (ir.runtime.resources) are authoritative: the workflow
  // says exactly what it uses and carries resource ids in the declaration —
  // no regex inference, no <NAME>_BINDING_ID env smuggling. The scan below
  // remains the legacy fallback for IRs that predate declarations.
  const declared = ir.runtime?.resources
  if (declared && declared.length > 0) {
    const seen = new Set<string>()
    const out: BindingRequirement[] = []
    for (const d of declared) {
      if (seen.has(d.name)) continue
      seen.add(d.name)
      out.push({
        name: d.name,
        type: d.kind as BindingType,
        source: 'declaration',
        ...(d.resourceId !== undefined
          ? { resourceId: d.resourceId }
          : d.resourceName !== undefined && { resourceId: d.resourceName }),
      })
    }
    for (const binding of profileBindings) {
      if (seen.has(binding.name)) continue
      seen.add(binding.name)
      out.push(binding)
    }
    return out
  }

  const seen = new Set<string>()
  const bindings: BindingRequirement[] = []

  function add(req: BindingRequirement) {
    if (seen.has(req.name)) return
    seen.add(req.name)
    bindings.push(req)
  }

  for (const binding of profileBindings) add(binding)

  if (envBindings) {
    for (const b of envBindings) {
      add({ name: b.name, type: b.type as BindingType, source: 'env-binding' })
    }
  }

  for (const node of ir.nodes) {
    const codeStrings: string[] = []
    for (const v of Object.values(node.data)) {
      if (typeof v === 'string') codeStrings.push(v)
    }

    for (const code of codeStrings) {
      for (const { pattern, type } of BINDING_PATTERNS) {
        const regex = new RegExp(pattern.source, 'g')
        let match: RegExpExecArray | null
        while ((match = regex.exec(code)) !== null) {
          add({ name: match[1]!, type, source: 'code-scan', nodeId: node.id })
        }
      }
    }
  }

  return bindings
}

export function detectBindingsFromSource(source: string): BindingRequirement[] {
  const seen = new Set<string>()
  const bindings: BindingRequirement[] = []

  for (const { pattern, type } of BINDING_PATTERNS) {
    const regex = new RegExp(pattern.source, 'g')
    let match: RegExpExecArray | null
    while ((match = regex.exec(source)) !== null) {
      const key = `${type}:${match[1]!}`
      if (seen.has(key)) continue
      seen.add(key)
      bindings.push({ name: match[1]!, type, source: 'code-scan' })
    }
  }

  return bindings
}

const BINDING_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const KNOWN_BINDING_TYPES = new Set<string>([
  'kv',
  'd1',
  'r2',
  'queue',
  'secret',
  'variable',
  'service',
  'ai',
  'vectorize',
  'analytics_engine',
  'hyperdrive',
  'browser',
])

/** What a call node names, so two nodes naming one target may share a binding. */
function calledName(node: { type: string; data: Record<string, unknown> }): string {
  const cf = cloudflareCallParams(node.data)
  return callTargetSide(node.data) === 'cloudflare'
    ? `${node.type}:cloudflare:${cf.scriptName ?? ''}:${cf.workflowName ?? ''}:${cf.className ?? ''}`
    : `${node.type}:awaitstep:${pickedCallTarget(node)}`
}

/** The deployed workflow's own binding: no call may take it. */
export const SELF_BINDING = 'WORKFLOW'

/** AwaitStep's own names (its run tracker, report variables, the bindings it derives for picked targets). */
export const RESERVED_PREFIX = 'AWAITSTEP_'

/**
 * Every call node's Env binding: one there must be (a typed class or Worker
 * name with no letters or digits gives none), a valid identifier, and its
 * own. Two nodes of either kind reaching different targets through one name
 * would both be emitted and one would call the other's target, or the upload
 * would be refused; so would one taking the workflow's own binding or a
 * declared resource's name, or one AwaitStep keeps for itself. A node naming
 * no target yet is the IR's to report.
 */
export function validateCallBindings(ir: ArtifactIR): ValidationError[] {
  const errors: ValidationError[] = []
  const taken = new Map<string, string>([[SELF_BINDING, 'the workflow’s own binding']])
  for (const resource of ir.runtime?.resources ?? []) {
    taken.set(resource.name, `the resource "${resource.name}"`)
  }
  const claimed = new Map<string, { nodeName: string; target: string }>()
  for (const node of ir.nodes) {
    if (!isCallNodeType(node.type) || callTargetProblems(node).length > 0) continue
    const what = node.type === 'sub_workflow' ? 'Call Workflow' : 'Call Function'
    const binding =
      node.type === 'sub_workflow' ? subWorkflowBindingName(node) : subScriptBindingName(node)
    const error = (message: string) =>
      errors.push({ path: `nodes.${node.id}.data.params`, message, nodeId: node.id })
    if (!binding) {
      error(
        `${what} "${node.name}" has no binding: its ${node.type === 'sub_workflow' ? 'class' : 'Worker'} name has no letters or digits. Set one with cf.binding.`,
      )
      continue
    }
    if (!BINDING_NAME_PATTERN.test(binding)) {
      error(
        `${what} "${node.name}" can’t use the binding "${binding}": use letters, digits and underscores, not starting with a digit.`,
      )
      continue
    }
    if (cloudflareCallParams(node.data).binding?.toUpperCase().startsWith(RESERVED_PREFIX)) {
      error(
        `${what} "${node.name}" can’t use the binding "${binding}": names starting with ${RESERVED_PREFIX} are AwaitStep’s own.`,
      )
      continue
    }
    const reserved = taken.get(binding)
    if (reserved) {
      error(
        `${what} "${node.name}" uses the binding "${binding}", which is ${reserved}. Rename it with cf.binding.`,
      )
      continue
    }
    const target = calledName(node)
    const prior = claimed.get(binding)
    if (prior && prior.target !== target) {
      error(
        `Call nodes "${prior.nodeName}" and "${node.name}" both use the binding "${binding}" for different targets. Rename one with cf.binding.`,
      )
      continue
    }
    claimed.set(binding, { nodeName: node.name, target })
  }
  return errors
}

/**
 * Validates runtime binding declarations against Cloudflare's rules: names
 * must be valid identifiers (they become fields on the Worker Env) and types
 * must be kinds this provider can provision. Declarations are new surface, so
 * strict validation here cannot reject any stored legacy workflow.
 */
export function validateBindingDeclarations(ir: WorkflowIR): ValidationError[] {
  const errors: ValidationError[] = []
  const kinds = new Map<string, string>()
  for (const declaration of ir.runtime?.resources ?? []) {
    const declaredKind = kinds.get(declaration.name)
    if (declaredKind !== undefined && declaredKind !== declaration.kind) {
      errors.push({
        path: 'runtime.resources',
        message: `Resource "${declaration.name}" is declared as ${declaredKind} and as ${declaration.kind}; a binding name has one kind`,
      })
    } else if (declaredKind === undefined) {
      kinds.set(declaration.name, declaration.kind)
    }
    if (!BINDING_NAME_PATTERN.test(declaration.name)) {
      errors.push({
        path: 'runtime.resources',
        message: `Resource name "${declaration.name}" must be a valid identifier (letters, digits, underscores; not starting with a digit)`,
      })
    }
    if (!KNOWN_BINDING_TYPES.has(declaration.kind)) {
      errors.push({
        path: 'runtime.resources',
        message: `Resource "${declaration.name}" has unknown kind "${declaration.kind}" — supported: ${[...KNOWN_BINDING_TYPES].join(', ')}`,
      })
    }
  }
  return errors
}
