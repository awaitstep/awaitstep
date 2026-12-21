import { readDuration } from './pause-duration.js'
import { isDurableHttpRequest } from './bundled-nodes/http-request.js'
import { maskNonCode } from './code-mask.js'
import { isBuiltinNodeType, type ValidationError, type WorkflowNode } from './types.js'

// Cloudflare's "Rules of Workflows" that a saved graph can break, checked at
// save, at deploy and in the editor. A run's code runs again from the top
// after every sleep, wait and restart, and only step results are kept.

/** The longest timeout a step may have: Cloudflare's advice for one step.do. */
export const MAX_STEP_TIMEOUT_MS = 30 * 60_000

export const MAX_STEP_TIMEOUT_TEXT = '30 minutes'

/** The default Cloudflare gives a step with no timeout, as the timeout field shows it. */
export const DEFAULT_STEP_TIMEOUT_HINT = "10 minutes (Cloudflare's default)"

export const RACE_REMOVED_MESSAGE =
  "Race was removed: put the arms' work in one step and use `Promise.race` in its code."

/**
 * Calls whose answer changes from one run of the code to the next. In a
 * condition they can send a replay down another path than the first run took.
 * `new Date(...)` with an argument reads that argument, so it stays allowed.
 */
const REPLAY_UNSAFE_CALLS: readonly { re: RegExp; text: string }[] = [
  { re: /\bDate\s*\.\s*now\s*\(/, text: 'Date.now()' },
  { re: /\bnew\s+Date\b\s*(?:\(\s*\)|(?![\s(]))/, text: 'new Date()' },
  { re: /\bMath\s*\.\s*random\s*\(/, text: 'Math.random()' },
  { re: /\bcrypto\s*\.\s*randomUUID\s*\(/, text: 'crypto.randomUUID()' },
]

/**
 * The first call in `expression` whose answer changes between replays
 * (`Date.now()`, `new Date()`, `Math.random()`, `crypto.randomUUID()`), or
 * null. Strings and comments are not code and are not read.
 */
export function replayUnsafeCall(expression: string): string | null {
  const code = maskNonCode(expression)
  for (const call of REPLAY_UNSAFE_CALLS) if (call.re.test(code)) return call.text
  return null
}

/** The fields of a node that pick a run's path: conditions and a loop's collection. */
function pathFields(node: WorkflowNode): { path: string; value: string; what: string }[] {
  const fields: { path: string; value: string; what: string }[] = []
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  if (node.type === 'branch' && Array.isArray(node.data.branches)) {
    node.data.branches.forEach((arm: unknown, i: number) => {
      const condition = text((arm as { condition?: unknown } | null)?.condition)
      fields.push({ path: `data.branches.${i}.condition`, value: condition, what: 'condition' })
    })
  }
  // Only the field the loop's type uses: a field left from another type is never generated.
  if (node.type === 'loop' && node.data.loopType === 'while') {
    fields.push({ path: 'data.condition', value: text(node.data.condition), what: 'condition' })
  }
  if (node.type === 'loop' && node.data.loopType === 'forEach') {
    fields.push({ path: 'data.collection', value: text(node.data.collection), what: 'collection' })
  }
  if (node.type === 'break') {
    fields.push({ path: 'data.condition', value: text(node.data.condition), what: 'condition' })
  }
  return fields
}

/**
 * Whether the node's generated code is a `step.do` that carries a timeout: a
 * step that is not inline, a durable HTTP request, a Call Function and a
 * custom node that is not inline (the same nodes codegen's
 * `appliedStepSettings` gives a timeout, a wait aside: a wait's timeout is no
 * step's). Sleeps, waits, a Call Workflow's wait and the containers are no
 * step, so a timeout left on them is never used.
 */
function runsAsTimedStep(node: WorkflowNode): boolean {
  switch (node.type) {
    case 'step':
      return node.data.inline !== true
    case 'http_request':
      return isDurableHttpRequest(node)
    case 'sub_script':
      return true
    default:
      return !isBuiltinNodeType(node.type) && node.data.inline !== true
  }
}

/**
 * A step setting a node's generated step carries (its timeout or its retry delay), with where it is
 * kept. A node's own config wins whole. Without one, a step, a durable HTTP request and a Call
 * Function read the loose field, when it is set.
 */
function stepSetting(
  node: WorkflowNode,
  inConfig: (config: NonNullable<WorkflowNode['config']>) => unknown,
  configPath: string,
  dataField: string,
): { path: string; value: unknown }[] {
  if (!runsAsTimedStep(node)) return []
  if (node.config) {
    const value = inConfig(node.config)
    return value === undefined ? [] : [{ path: configPath, value }]
  }
  if (!isBuiltinNodeType(node.type)) return []
  const loose = node.data[dataField]
  if (loose === undefined || loose === null || (typeof loose === 'string' && !loose.trim()))
    return []
  return [{ path: `data.${dataField}`, value: loose }]
}

/**
 * Why `timeout` can't be a step's timeout, or null when it can: one written other than the way
 * every duration is ({@link readDuration}), or one over {@link MAX_STEP_TIMEOUT_TEXT}.
 */
export function stepTimeoutProblem(timeout: unknown): string | null {
  const ms = readDuration(timeout)
  if (typeof ms === 'string') return ms
  if (ms > MAX_STEP_TIMEOUT_MS) {
    return `is over ${MAX_STEP_TIMEOUT_TEXT}. To wait longer, use Wait for Event, or check in a loop with a Sleep`
  }
  return null
}

/** A step's own `data` setting given as a number: the generated code reads only text there, and drops it. */
function looseNumber(setting: { path: string; value: unknown }): boolean {
  return setting.path.startsWith('data.') && typeof setting.value !== 'string'
}

/** A workflow step's durations, written the way the canvas writes them. */
function stepSettingProblems(node: WorkflowNode, label: string): ValidationError[] {
  const errors: ValidationError[] = []
  const timeouts = stepSetting(node, (config) => config.timeout, 'config.timeout', 'timeout')
  const delays = stepSetting(node, (config) => config.retries?.delay, 'config.retries.delay', 'retryDelay') // prettier-ignore
  for (const [settings, what] of [
    [timeouts, 'step timeout'],
    [delays, 'retry delay'],
  ] as const) {
    for (const setting of settings) {
      const problem = looseNumber(setting)
        ? 'is a number here: write it as text, like 30 seconds'
        : readDuration(setting.value)
      if (typeof problem !== 'string') continue
      errors.push({
        path: `nodes.${node.id}.${setting.path}`,
        message: `${label}: the ${what} ${problem}.`,
        nodeId: node.id,
      })
    }
  }
  return errors
}

/**
 * What in one node breaks Cloudflare's rules of Workflows: a Race node (it
 * was removed), a condition or loop collection that changes between replays,
 * and a step timeout over {@link MAX_STEP_TIMEOUT_TEXT}. Each error names the
 * node and carries its id, so the editor can point at it. A Function
 * (`kind: 'script'`) is held to the Race refusal only: it runs once per
 * request, with no replays and no Cloudflare step.
 */
export function workflowRuleProblems(
  node: WorkflowNode,
  kind: 'workflow' | 'script' = 'workflow',
): ValidationError[] {
  const errors: ValidationError[] = []
  const label = node.name || node.id
  if (node.type === 'race') {
    errors.push({ path: `nodes.${node.id}`, message: `${label}: ${RACE_REMOVED_MESSAGE}`, nodeId: node.id }) // prettier-ignore
    return errors
  }
  // A Function runs once per request: no replays, and no Cloudflare step to cap. Its runtime reads
  // its steps' durations itself.
  if (kind === 'script') return errors
  // Cloudflare reads a step's durations as written: "5 min" is five milliseconds to it.
  errors.push(...stepSettingProblems(node, label))
  for (const field of pathFields(node)) {
    const call = replayUnsafeCall(field.value)
    if (!call) continue
    errors.push({
      path: `nodes.${node.id}.${field.path}`,
      message: `${label}: the ${field.what} uses ${call}, which changes when the run is replayed. Compute it in a step first and use its result.`,
      nodeId: node.id,
    })
  }
  for (const timeout of stepSetting(
    node,
    (config) => config.timeout,
    'config.timeout',
    'timeout',
  )) {
    const ms = readDuration(timeout.value)
    // A timeout that can't be read, or that the code would drop, is refused above.
    if (typeof ms === 'string' || looseNumber(timeout)) continue
    const problem = stepTimeoutProblem(timeout.value)
    if (!problem) continue
    errors.push({
      path: `nodes.${node.id}.${timeout.path}`,
      message: `${label}: the step timeout ${problem}.`,
      nodeId: node.id,
    })
  }
  return errors
}
