import type {
  ArtifactIR,
  Result,
  ScriptIR,
  ValidationError,
  WorkflowIR,
  WorkflowNode,
} from './types.js'
import { isIdentifierName } from './identifiers.js'
import { GENERATED_BODY_NAMES } from './generated-names.js'
import { isBuiltinNodeType } from './types.js'
import { bundledNodeDefinitions } from './bundled-nodes/index.js'
import { configFields, controlValueRule, invalidControlFields } from './field-visibility.js'
import { durationFieldProblems } from './duration-fields.js'
import { builtinNodeDataSchemas, scriptIRSchema, workflowIRSchema } from './schema.js'
import { validateDependencySpecs } from './dependencies.js'
import { validateProjectFiles } from './project-files.js'
import { isArmEdgeOf, validateArmsIntoJoins } from './arms.js'
import { isSleepUntilTimestamp, SLEEP_UNTIL_TIMESTAMP_RULE } from './sleep-until.js'
import { MAX_LOOP_COUNT, MAX_LOOP_ITERATIONS, MAX_STEP_RETRIES } from './ceilings.js'
import { triggerSizeProblem, triggerProblems } from './trigger/trigger.js'
import { graphSizeProblem } from './graph-size.js'
import { workflowRuleProblems } from './workflow-rules.js'
import { callTargetProblems } from './call-targets.js'
import { callInputsDataProblems } from './trigger/call-inputs.js'

/**
 * Names a loop item cannot take: the step module's own parameters, the
 * loop's other bindings, and the names a loop body uses (the item would hide
 * them there). A `$` name is refused too: step module imports are `$<name>`.
 */
const LOOP_ITEM_TAKEN: ReadonlySet<string> = new Set([...GENERATED_BODY_NAMES, 'index', 'Promise'])

export function validateIR(input: unknown): Result<WorkflowIR, ValidationError[]> {
  const tooBig = graphSizeProblem(input)
  if (tooBig) return { ok: false, errors: [tooBig] }
  // The schema recurses into nested inputs, and the checks compile their patterns: a too-deep or
  // too-large trigger is refused first.
  const tooLarge = triggerSizeProblem((input as { trigger?: unknown } | null)?.trigger)
  if (tooLarge) return { ok: false, errors: [tooLarge] }
  const result = workflowIRSchema.safeParse(input)

  if (!result.success) {
    return { ok: false, errors: zodIssuesToErrors(input, result.error.issues) }
  }

  const ir = result.data as WorkflowIR
  const structuralErrors = validateStructure(ir)

  if (structuralErrors.length > 0) {
    return { ok: false, errors: structuralErrors }
  }

  return { ok: true, value: ir }
}

export function validateScript(input: unknown): Result<ScriptIR, ValidationError[]> {
  const tooBig = graphSizeProblem(input)
  if (tooBig) return { ok: false, errors: [tooBig] }
  // The schema recurses into nested inputs, and the checks compile their patterns: a too-deep or
  // too-large trigger is refused first.
  const tooLarge = triggerSizeProblem((input as { trigger?: unknown } | null)?.trigger)
  if (tooLarge) return { ok: false, errors: [tooLarge] }
  const result = scriptIRSchema.safeParse(input)

  if (!result.success) {
    return { ok: false, errors: zodIssuesToErrors(input, result.error.issues) }
  }

  const ir = result.data as ScriptIR
  const structuralErrors = [...validateStructure(ir), ...validateScriptCompatibility(ir)]

  if (structuralErrors.length > 0) {
    return { ok: false, errors: structuralErrors }
  }

  return { ok: true, value: ir }
}

/**
 * Dispatches to {@link validateIR} or {@link validateScript} based on the
 * `kind` discriminator. Treat absence of `kind` as `'workflow'` so legacy
 * stored IRs continue to validate.
 */
export function validateArtifact(input: unknown): Result<ArtifactIR, ValidationError[]> {
  const kind = (input as { kind?: string } | null)?.kind
  if (kind === 'script') {
    return validateScript(input)
  }
  return validateIR(input)
}

function zodIssuesToErrors(
  input: unknown,
  issues: { path: PropertyKey[]; message: string }[],
): ValidationError[] {
  const rawInput = input as { nodes?: { id?: string }[] }
  return issues.map((issue) => {
    const error: ValidationError = {
      path: issue.path.join('.'),
      message: issue.message,
    }
    if (issue.path[0] === 'nodes' && typeof issue.path[1] === 'number') {
      const nodeId = rawInput.nodes?.[issue.path[1]]?.id
      if (nodeId) error.nodeId = nodeId
    }
    return error
  })
}

export const SCRIPT_INCOMPATIBLE_NODE_TYPES = new Set(['wait_for_event', 'sleep', 'sleep_until'])

function validateScriptCompatibility(ir: ScriptIR): ValidationError[] {
  const errors: ValidationError[] = []
  for (const node of ir.nodes) {
    if (SCRIPT_INCOMPATIBLE_NODE_TYPES.has(node.type)) {
      errors.push({
        path: `nodes.${node.id}`,
        message: `Node type "${node.type}" requires a durable runtime and cannot be used in a script — use a workflow instead`,
        nodeId: node.id,
      })
    }
  }
  return errors
}

function validateStructure(ir: ArtifactIR): ValidationError[] {
  const errors: ValidationError[] = []

  // Dependency specs feed `npm install` on the deploy host — reject anything
  // beyond registry ranges here so bad specs never persist or deploy.
  if (ir.runtime?.dependencies) {
    errors.push(...validateDependencySpecs(ir.runtime.dependencies))
  }
  // Project files are written verbatim into the deploy directory — the same
  // gate keeps unsafe paths and oversized sources out of every version.
  if (ir.runtime?.files) {
    errors.push(...validateProjectFiles(ir.runtime.files))
  }
  if (ir.trigger) errors.push(...triggerProblems(ir.trigger))

  const nodeIds = new Set(ir.nodes.map((n) => n.id))

  if (!nodeIds.has(ir.entryNodeId)) {
    errors.push({
      path: 'entryNodeId',
      message: `Entry node "${ir.entryNodeId}" does not exist in nodes`,
    })
  }

  const seenIds = new Set<string>()
  for (const node of ir.nodes) {
    if (seenIds.has(node.id)) {
      errors.push({
        path: `nodes`,
        message: `Duplicate node id "${node.id}"`,
        nodeId: node.id,
      })
    }
    seenIds.add(node.id)
  }

  for (const edge of ir.edges) {
    if (!nodeIds.has(edge.source)) {
      errors.push({
        path: `edges.${edge.id}.source`,
        message: `Edge source "${edge.source}" does not exist in nodes`,
        nodeId: edge.source,
      })
    }
    if (!nodeIds.has(edge.target)) {
      errors.push({
        path: `edges.${edge.id}.target`,
        message: `Edge target "${edge.target}" does not exist in nodes`,
        nodeId: edge.target,
      })
    }
  }

  const cycleError = detectCycle(ir)
  if (cycleError) {
    errors.push(cycleError)
  }

  const unreachable = findUnreachableNodes(ir)
  const names = new Map(ir.nodes.map((n) => [n.id, n.name]))
  for (const nodeId of unreachable) {
    errors.push({
      path: `nodes`,
      message: `${names.get(nodeId) || nodeId} is not connected to the workflow’s start, so it would never run.`,
      nodeId,
    })
  }

  errors.push(...validateArmsIntoJoins(ir))

  // Type-specific validation
  errors.push(...validateTryCatchNodes(ir))
  for (const error of validateLoopAndBreakNodes(ir)) errors.push(error)
  const kind = ir.kind === 'script' ? 'script' : 'workflow'
  for (const node of ir.nodes) {
    errors.push(...validateNodeData(node, { kind }))
    errors.push(...workflowRuleProblems(node, kind))
  }

  return errors
}

export interface ValidateNodeDataOptions {
  /**
   * When true, also checks the data object against the per-type schemas
   * (builtinNodeDataSchemas). Strict checks are for editor diagnostics and
   * v2-authoring paths — they must NOT gate saving or deploying, because
   * stored v1 rows predate any data validation and may hold shapes the
   * schemas reject (e.g. string counts, branch arms without a condition).
   * The always-on rules do gate them: each refuses data the generated code
   * cannot run (a Sleep Until date that would be an Invalid Date).
   */
  strict?: boolean
  /** Where the node is placed: in a function, the fields only a workflow shows are not checked. */
  kind?: 'workflow' | 'script'
}

/**
 * Per-node data validation for builtin types. Always applies the semantic
 * rules that save and deploy enforce (loop variants, sub-workflow identity,
 * a Sleep Until's fixed date); `strict` adds schema-driven shape checks on top.
 * Errors are collected, never thrown.
 */
export function validateNodeData(
  node: WorkflowNode,
  options?: ValidateNodeDataOptions,
): ValidationError[] {
  const errors: ValidationError[] = []
  if (!isBuiltinNodeType(node.type)) return errors

  if (options?.strict) {
    const schema = builtinNodeDataSchemas[node.type]
    const parsed = schema.safeParse(node.data)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({
          path: `nodes.${node.id}.data.${issue.path.join('.')}`,
          message: issue.message,
          nodeId: node.id,
        })
      }
    }
  }

  // A field other fields' visibility depends on holds a value of its own
  // kind, or the checks and the generated code would read it differently (a
  // lowercase "post" drops the body; a "false" string skips the timeout's
  // check but still waits). A loop's type has its own rule below.
  const definition = bundledNodeDefinitions.find((def) => def.id === node.type)
  if (definition) {
    const fields = configFields(definition)
    for (const fieldId of invalidControlFields(definition, node.data)) {
      if (node.type === 'loop' && fieldId === 'loopType') continue
      const field = fields[fieldId]!
      const value = node.data[fieldId]
      errors.push({
        path: `nodes.${node.id}.data.${fieldId}`,
        message: `"${node.name}" has ${field.label} ${JSON.stringify(value)}; ${controlValueRule(field, value)}`,
        nodeId: node.id,
      })
    }
  }

  if (node.type === 'loop') {
    const loopType = node.data.loopType as string | undefined
    if (!loopType || !['forEach', 'while', 'times'].includes(loopType)) {
      errors.push({
        path: `nodes.${node.id}.data.loopType`,
        message: `Loop node "${node.name}" must have loopType of "forEach", "while", or "times"`,
        nodeId: node.id,
      })
    }

    if (loopType === 'forEach' && !node.data.collection) {
      errors.push({
        path: `nodes.${node.id}.data.collection`,
        message: `forEach loop "${node.name}" requires a collection expression`,
        nodeId: node.id,
      })
    }

    // The item name is a binding in generated code and a key a body step reads
    // from `inputs`: a plain identifier, not a keyword, not a name the step
    // module already has.
    const itemVar = node.data.itemVar
    if (
      itemVar !== undefined &&
      (typeof itemVar !== 'string' ||
        !isIdentifierName(itemVar) ||
        itemVar.startsWith('$') ||
        LOOP_ITEM_TAKEN.has(itemVar))
    ) {
      errors.push({
        path: `nodes.${node.id}.data.itemVar`,
        message: `Loop "${node.name}" item name must be a plain identifier that is not a keyword, does not start with $, and is not one of ${[...LOOP_ITEM_TAKEN].join(', ')}`,
        nodeId: node.id,
      })
    }

    if (loopType === 'times') {
      const count = node.data.count as number | string | undefined
      // A count stored as text ('5', from before counts were numbers) is read as its number. Any other
      // text is no count: it would be written into the loop as code, past the ceiling.
      const whole =
        typeof count === 'number' ? Number.isInteger(count) : /^\d+$/.test(String(count))
      if (count === undefined || Number(count) < 1) {
        errors.push({
          path: `nodes.${node.id}.data.count`,
          message: `times loop "${node.name}" requires a count >= 1`,
          nodeId: node.id,
        })
      } else if (!whole || Number(count) > MAX_LOOP_COUNT) {
        errors.push({
          path: `nodes.${node.id}.data.count`,
          message: `times loop "${node.name}" takes a whole count of at most ${MAX_LOOP_COUNT}`,
          nodeId: node.id,
        })
      }
    }

    if (loopType === 'while') {
      // A blank condition repeats until a Break node: the generated loop's own count is what ends it otherwise.
      const most = node.data.maxIterations
      if (
        most !== undefined &&
        (typeof most !== 'number' ||
          !Number.isInteger(most) ||
          most < 1 ||
          most > MAX_LOOP_ITERATIONS)
      ) {
        errors.push({
          path: `nodes.${node.id}.data.maxIterations`,
          message: `while loop "${node.name}" takes a whole number of iterations from 1 to ${MAX_LOOP_ITERATIONS}`,
          nodeId: node.id,
        })
      }
    }
  }

  // Each retry is another run of the step, and another bill for it.
  for (const [path, limit] of [
    ['config.retries.limit', node.config?.retries?.limit],
    ['data.retryLimit', node.data.retryLimit],
  ] as const) {
    // Text too: a limit saved as '500' is still five hundred.
    if (
      (typeof limit === 'number' || typeof limit === 'string') &&
      !(Number(limit) <= MAX_STEP_RETRIES)
    ) {
      errors.push({
        path: `nodes.${node.id}.${path}`,
        message: `"${node.name}" may retry at most ${MAX_STEP_RETRIES} times`,
        nodeId: node.id,
      })
    }
  }

  // Every duration a built-in node shows, as the canvas writes it and at most a year.
  const placement = options?.kind === 'script' ? 'function' : 'workflow'
  for (const { id, label, problem } of durationFieldProblems(node, undefined, placement)) {
    errors.push({
      path: `nodes.${node.id}.data.${id}`,
      message: `${definition?.name ?? node.type} "${node.name}": ${label} ${problem}`,
      nodeId: node.id,
    })
  }

  if (node.type === 'sleep_until' && !isSleepUntilTimestamp(node.data.timestamp)) {
    errors.push({
      path: `nodes.${node.id}.data.timestamp`,
      message: `Sleep Until "${node.name}" ${SLEEP_UNTIL_TIMESTAMP_RULE}`,
      nodeId: node.id,
    })
  }

  for (const problem of callInputsDataProblems(node)) {
    errors.push({
      path: `nodes.${node.id}.data.inputs`,
      message: `"${node.name}": ${problem}`,
      nodeId: node.id,
    })
  }

  for (const problem of callTargetProblems(node)) {
    errors.push({
      path: `nodes.${node.id}.data.${problem.field.startsWith('cf.') ? `params.${problem.field}` : problem.field}`,
      message: `"${node.name}": ${problem.message}`,
      nodeId: node.id,
    })
  }

  return errors
}

// ── Try / Catch validation ──

function validateTryCatchNodes(ir: ArtifactIR): ValidationError[] {
  const errors: ValidationError[] = []
  const edgesBySource = groupEdgesBySource(ir)

  for (const node of ir.nodes) {
    if (node.type !== 'try_catch') continue
    const outEdges = edgesBySource.get(node.id) ?? []
    const labels = new Set(outEdges.map((e) => e.label).filter(Boolean))

    if (!labels.has('try')) {
      errors.push({
        path: `nodes.${node.id}`,
        message: `Try / Catch node "${node.name}" must have a "try" edge`,
        nodeId: node.id,
      })
    }
    if (!labels.has('catch')) {
      errors.push({
        path: `nodes.${node.id}`,
        message: `Try / Catch node "${node.name}" must have a "catch" edge`,
        nodeId: node.id,
      })
    }

    for (const edge of outEdges) {
      if (edge.label && !['try', 'catch', 'finally', 'then'].includes(edge.label)) {
        errors.push({
          path: `edges.${edge.id}`,
          message: `Try / Catch edge label must be "try", "catch", or "finally" — got "${edge.label}"`,
          nodeId: node.id,
        })
      }
    }
  }

  return errors
}

// ── Loop + Break validation ──

function validateLoopAndBreakNodes(ir: ArtifactIR): ValidationError[] {
  const errors: ValidationError[] = []
  const nodeMap = new Map(ir.nodes.map((n) => [n.id, n]))
  const edgesBySource = groupEdgesBySource(ir)
  const reportedInner = new Set<string>()

  for (const node of ir.nodes) {
    if (node.type !== 'loop') continue
    const outEdges = edgesBySource.get(node.id) ?? []
    const hasBody = outEdges.some((e) => e.label === 'body')

    if (!hasBody) {
      errors.push({
        path: `nodes.${node.id}`,
        message: `Loop node "${node.name}" must have a "body" edge`,
        nodeId: node.id,
      })
    }

    // Data rules (loopType variants) live in validateNodeData.

    // v1: disallow nested loops. Each inner loop is reported once, against
    // the first loop found around it, and the walk skips that loop's body
    // (the inner loop's own walk covers it): n nested loops make n errors,
    // in linear time.
    const bodyNodes = collectContainedNodes(
      node.id,
      'body',
      ir,
      (edge) => edge.label === 'body' && nodeMap.get(edge.source)?.type === 'loop',
    )
    for (const bodyNodeId of bodyNodes) {
      const bodyNode = nodeMap.get(bodyNodeId)
      if (bodyNode?.type === 'loop' && !reportedInner.has(bodyNodeId)) {
        reportedInner.add(bodyNodeId)
        errors.push({
          path: `nodes.${bodyNodeId}`,
          message: `Nested loops are not supported — loop "${bodyNode.name}" is inside loop "${node.name}"`,
          nodeId: bodyNodeId,
        })
      }
    }
  }

  // Break/exit nodes are valid both inside and outside loops.
  // Inside loops: generates `break;`. Outside: generates `return;`.

  return errors
}

// ── Containment map ──
// Maps each node to the container node it's inside (branch/parallel/try_catch/loop).
// Traverses container edges (labeled) to find transitive containment.

interface ContainerInfo {
  containerId: string
  type: string
}

export function buildContainmentMap(ir: ArtifactIR): Map<string, ContainerInfo> {
  const containment = new Map<string, ContainerInfo>()
  const nodeMap = new Map(ir.nodes.map((n) => [n.id, n]))
  const containerTypes = new Set(['branch', 'parallel', 'try_catch', 'loop'])
  // Only a container's arms hold its children: its `then` leads past it.
  const arms = (node: WorkflowNode) => (edge: ArtifactIR['edges'][number]) =>
    isArmEdgeOf(node.type, edge.label)

  // A graph with a cycle sorts only partly: every container still gets its children.
  for (const node of ir.nodes) {
    if (!containerTypes.has(node.type)) continue
    for (const childId of collectContainedNodes(node.id, arms(node), ir)) {
      if (!containment.has(childId)) {
        containment.set(childId, { containerId: node.id, type: node.type })
      }
    }
  }

  // A container sits in its outer container's arm, so it sorts after it: in this
  // order the innermost container is written last and wins.
  for (const nodeId of topoSort(ir)) {
    const node = nodeMap.get(nodeId)
    if (!node || !containerTypes.has(node.type)) continue
    for (const childId of collectContainedNodes(node.id, arms(node), ir)) {
      containment.set(childId, { containerId: node.id, type: node.type })
    }
  }

  return containment
}

interface GraphShape {
  adj: Map<string, string[]>
  inDegree: Map<string, number>
  bySource: Map<string, ArtifactIR['edges']>
}

/** Built once per document: every container's walk reads the same graph. */
const SHAPES = new WeakMap<ArtifactIR, GraphShape>()
function graphShape(ir: ArtifactIR): GraphShape {
  const known = SHAPES.get(ir)
  if (known) return known
  const adj = new Map<string, string[]>()
  const inDegree = new Map<string, number>()
  for (const node of ir.nodes) {
    adj.set(node.id, [])
    inDegree.set(node.id, 0)
  }
  for (const edge of ir.edges) {
    adj.get(edge.source)?.push(edge.target)
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1)
  }
  const shape = { adj, inDegree, bySource: groupEdgesBySource(ir) }
  SHAPES.set(ir, shape)
  return shape
}

/**
 * The nodes inside a container's arms: those behind the edges labelled
 * `arms`, or that `arms` accepts. The walk does not follow an edge `skip` accepts.
 */
function collectContainedNodes(
  containerId: string,
  arms: string | ((edge: ArtifactIR['edges'][number]) => boolean),
  ir: ArtifactIR,
  skip?: (edge: ArtifactIR['edges'][number]) => boolean,
): Set<string> {
  const { adj, inDegree, bySource } = graphShape(ir)
  const startIds = (bySource.get(containerId) ?? [])
    .filter((e) => (typeof arms === 'string' ? e.label === arms : arms(e)))
    .map((e) => e.target)

  const contained = new Set<string>()
  const queue = [...startIds]

  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!
    if (contained.has(id) || id === containerId) continue
    contained.add(id)

    const successors = skip
      ? (bySource.get(id) ?? []).filter((edge) => !skip(edge)).map((edge) => edge.target)
      : (adj.get(id) ?? [])
    for (const succ of successors) {
      // Stop at nodes with in-degree > 1 that aren't direct targets (join nodes)
      if ((inDegree.get(succ) ?? 0) > 1 && !startIds.includes(succ)) continue
      if (!contained.has(succ)) queue.push(succ)
    }
  }

  return contained
}

// ── Helpers ──

function groupEdgesBySource(ir: ArtifactIR): Map<string, typeof ir.edges> {
  const map = new Map<string, typeof ir.edges>()
  for (const edge of ir.edges) {
    const list = map.get(edge.source) ?? []
    list.push(edge)
    map.set(edge.source, list)
  }
  return map
}

function topoSort(ir: ArtifactIR): string[] {
  const adj = new Map<string, string[]>()
  for (const node of ir.nodes) adj.set(node.id, [])
  for (const edge of ir.edges) adj.get(edge.source)?.push(edge.target)

  const inDegree = new Map<string, number>()
  for (const node of ir.nodes) inDegree.set(node.id, 0)
  for (const edge of ir.edges) inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1)

  const queue: string[] = []
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id)
  }

  const sorted: string[] = []
  while (queue.length > 0) {
    const id = queue.shift()!
    sorted.push(id)
    for (const succ of adj.get(id) ?? []) {
      const deg = (inDegree.get(succ) ?? 1) - 1
      inDegree.set(succ, deg)
      if (deg === 0) queue.push(succ)
    }
  }

  return sorted
}

function detectCycle(ir: ArtifactIR): ValidationError | null {
  if (
    !graphHasCycle(
      ir.nodes.map((node) => node.id),
      ir.edges,
    )
  )
    return null
  return { path: 'edges', message: 'Workflow graph contains a cycle' }
}

/**
 * Whether the edges between the given nodes form a cycle: a topological sort
 * that can't place every node. Without recursion, so a long chain can't
 * exhaust the stack. Edges to or from other ids are ignored.
 */
export function graphHasCycle(
  nodeIds: readonly string[],
  edges: readonly { source: string; target: string }[],
): boolean {
  const inDegree = new Map(nodeIds.map((id) => [id, 0]))
  const next = new Map<string, string[]>()
  for (const edge of edges) {
    if (!inDegree.has(edge.source) || !inDegree.has(edge.target)) continue
    inDegree.set(edge.target, inDegree.get(edge.target)! + 1)
    const list = next.get(edge.source)
    if (list) list.push(edge.target)
    else next.set(edge.source, [edge.target])
  }
  const ready = [...inDegree].filter(([, count]) => count === 0).map(([id]) => id)
  let placed = 0
  while (ready.length > 0) {
    const id = ready.pop()!
    placed++
    for (const target of next.get(id) ?? []) {
      const left = inDegree.get(target)! - 1
      inDegree.set(target, left)
      if (left === 0) ready.push(target)
    }
  }
  return placed < inDegree.size
}

function findUnreachableNodes(ir: ArtifactIR): string[] {
  const adjacency = new Map<string, string[]>()
  for (const node of ir.nodes) {
    adjacency.set(node.id, [])
  }
  for (const edge of ir.edges) {
    adjacency.get(edge.source)?.push(edge.target)
  }

  const reachable = new Set<string>()
  const queue = [ir.entryNodeId]
  reachable.add(ir.entryNodeId)

  while (queue.length > 0) {
    const current = queue.shift()!
    for (const neighbor of adjacency.get(current) ?? []) {
      if (!reachable.has(neighbor)) {
        reachable.add(neighbor)
        queue.push(neighbor)
      }
    }
  }

  return ir.nodes.filter((n) => !reachable.has(n.id)).map((n) => n.id)
}
