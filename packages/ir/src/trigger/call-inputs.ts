import { subScriptDefinition } from '../bundled-nodes/sub-script.js'
import { subWorkflowDefinition } from '../bundled-nodes/sub-workflow.js'
import { scanExpressions } from '../expressions/parse.js'
import { configFields, visibleFields, type ConfigSchemaSource } from '../field-visibility.js'
import { isIdentifierName } from '../identifiers.js'
import type { HttpMethod } from '../types.js'
import { validateInputs, type TriggerInput, type TriggerInputShape } from './inputs.js'
import { INHERITED_NAMES, MAX_INPUT_DEPTH, inputSourceOf } from './trigger.js'

// A call node's inputs, set one per input the target's Trigger node declares:
// what the call sends, and how that compares with what the target takes. The
// panel, a save and a deploy all judge a call with these.

/** The `callInputs` field of each call node type, and the code field it stands in for. */
interface CallInputsDefinition {
  schema: ConfigSchemaSource
  codeField: string
}

const CALL_INPUTS_FIELDS: Readonly<Record<string, CallInputsDefinition>> = {
  sub_workflow: callInputsFieldOf(subWorkflowDefinition.configSchema),
  sub_script: callInputsFieldOf(subScriptDefinition.configSchema),
}

function callInputsFieldOf(schema: ConfigSchemaSource): CallInputsDefinition {
  const field = configFields(schema)['inputs']
  if (field?.type !== 'callInputs' || !field.codeField) {
    throw new Error('A call node has no inputs field')
  }
  return { schema, codeField: field.codeField }
}

/** The code field a call node's inputs stand in for (`input`, `body`), or undefined for any other node. */
export function callInputsCodeField(nodeType: string): string | undefined {
  return Object.hasOwn(CALL_INPUTS_FIELDS, nodeType)
    ? CALL_INPUTS_FIELDS[nodeType]!.codeField
    : undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** A call node's `inputs` as saved: one value per input, or undefined when unset. */
export function savedCallInputs(
  data: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  return recordOf(data['inputs'])
}

/**
 * The inputs a call node sends in place of its code field: its `inputs`
 * while they are in use (set, on a target picked on AwaitStep, in a request
 * that sends a body). Undefined otherwise, when the code field is what is
 * sent. Codegen sends these; the checks judge them.
 */
export function callInputsInUse(node: {
  type: string
  data: Readonly<Record<string, unknown>>
}): Record<string, unknown> | undefined {
  if (!Object.hasOwn(CALL_INPUTS_FIELDS, node.type)) return undefined
  const visible = visibleFields(CALL_INPUTS_FIELDS[node.type]!.schema, node.data)
  return Object.hasOwn(visible, 'inputs') ? savedCallInputs(node.data) : undefined
}

/**
 * What a call node sends, input by input, when it is set as a form: its
 * `inputs`, or nothing at all when neither they nor its code are set. Null
 * when the call is written as code (one expression, checked when it runs),
 * when the node isn't a call, or when its inputs field is hidden (a
 * Cloudflare target, a request that sends no body).
 */
export function callInputValues(node: {
  type: string
  data: Readonly<Record<string, unknown>>
}): Record<string, unknown> | null {
  if (!Object.hasOwn(CALL_INPUTS_FIELDS, node.type)) return null
  const { schema, codeField } = CALL_INPUTS_FIELDS[node.type]!
  const visible = visibleFields(schema, node.data)
  if (!Object.hasOwn(visible, 'inputs')) return null
  const saved = savedCallInputs(node.data)
  if (saved) return saved
  const code = node.data[codeField]
  return typeof code === 'string' && code.trim() !== '' ? null : {}
}

/**
 * The inputs a call to the target fills, from its Trigger node, defaults
 * kept: the target checks and defaults what it is sent. A workflow does so
 * for every run, however it starts. A function reads its inputs from the
 * request, so only from a JSON body (a GET or DELETE trigger reads the query
 * string, which a call's form does not write, and a function with HTTP off
 * takes no call at all).
 */
export function inputsACallFills(
  kind: 'workflow' | 'script',
  inputs: readonly TriggerInput[] | null | undefined,
  method: HttpMethod | null | undefined,
): TriggerInput[] {
  if (!Array.isArray(inputs) || inputs.length === 0) return []
  if (kind === 'script') return method && inputSourceOf(method) === 'body' ? [...inputs] : []
  return [...inputs]
}

/** Whether a value is a `{{ }}` expression: what it holds is only known when the call runs. */
export function isCallInputExpression(value: unknown): value is string {
  return typeof value === 'string' && scanExpressions(value).length > 0
}

function isWholeExpression(value: string): boolean {
  const spans = scanExpressions(value)
  return spans.length === 1 && value.trim() === spans[0]!.raw
}

/** Whether a call must send an input: one that is required and has no default to fall back on. */
export function isRequiredInput(input: TriggerInputShape): boolean {
  return input.required !== false && input.default === undefined
}

/** Whether a call's input value counts as sent: an empty one, or null, is left out. */
function isSent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

/** What is wrong with one of a call's inputs. */
export interface CallInputProblem {
  /** The input's name. */
  name: string
  /** Left out though required, not one the target takes, or a literal its rules refuse. */
  kind: 'missing' | 'unknown' | 'invalid'
  /** Said beside the input: "Required", or what its rules ask. */
  message: string
}

/**
 * Each declared input as a sent value is checked: required, its default
 * dropped. One list per input object, kept as long as it is, so the
 * validator's own cache holds its schema (and every pattern compiled in it)
 * across the calls a save or a render judges against the same target.
 */
const SENT_AS = new WeakMap<TriggerInput, readonly TriggerInput[]>()

function sentAs(input: TriggerInput): readonly TriggerInput[] {
  let list = SENT_AS.get(input)
  if (!list) {
    const { default: _default, ...rules } = input
    list = [{ ...rules, required: true }]
    SENT_AS.set(input, list)
  }
  return list
}

/**
 * The required inputs a call leaves out, by name: what a deploy refuses. No
 * value is checked against its rules, so nothing is compiled.
 */
export function missingCallInputs(
  values: Readonly<Record<string, unknown>>,
  declared: readonly TriggerInput[],
): string[] {
  return declared
    .filter((input) => isRequiredInput(input))
    .filter((input) => !isSent(Object.hasOwn(values, input.name) ? values[input.name] : undefined))
    .map((input) => input.name)
}

/**
 * How a call's inputs compare with what the target declares: each required
 * input left out, each name it doesn't take, and each literal its rules
 * refuse (checked with the Trigger node's own validator). An expression is
 * taken as it is, unless text around it makes text of an input that isn't.
 */
export function callInputProblems(
  values: Readonly<Record<string, unknown>>,
  declared: readonly TriggerInput[],
): CallInputProblem[] {
  const problems: CallInputProblem[] = []
  const names = new Set(declared.map((input) => input.name))
  for (const input of declared) {
    const value = Object.hasOwn(values, input.name) ? values[input.name] : undefined
    if (!isSent(value)) {
      if (isRequiredInput(input)) {
        problems.push({ name: input.name, kind: 'missing', message: 'Required' })
      }
      continue
    }
    if (isCallInputExpression(value)) {
      if (input.type !== 'string' && !isWholeExpression(value)) {
        problems.push({
          name: input.name,
          kind: 'invalid',
          message: 'Use one {{ }} alone here: text around it sends text',
        })
      }
      continue
    }
    const checked = validateInputs(sentAs(input), { [input.name]: value })
    if (!checked.ok) {
      // A nested value says where it sits: `address.city: Required`.
      const { path, message } = checked.fields[0]!
      const inner = path.startsWith(`${input.name}.`) ? path.slice(input.name.length + 1) : ''
      problems.push({
        name: input.name,
        kind: 'invalid',
        message: inner ? `${inner}: ${message}` : message,
      })
    }
  }
  for (const name of Object.keys(values)) {
    if (!names.has(name)) {
      problems.push({ name, kind: 'unknown', message: 'Not an input it takes' })
    }
  }
  return problems
}

/** The most inputs a call sets: as many as a Trigger node may declare. */
export const MAX_CALL_INPUTS = 100

/** How deep a call's literal may nest: past what any declared input can take, and far short of a stack. */
export const MAX_CALL_INPUT_DEPTH = MAX_INPUT_DEPTH * 2

/** Whether a value nests deeper than `limit` lists and objects, walked without recursion. */
function nestsDeeperThan(value: unknown, limit: number): boolean {
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }]
  while (stack.length > 0) {
    const { value: at, depth } = stack.pop()!
    if (at === null || typeof at !== 'object') continue
    if (depth >= limit) return true
    for (const inner of Object.values(at as Record<string, unknown>)) {
      stack.push({ value: inner, depth: depth + 1 })
    }
  }
  return false
}

/**
 * Why a call node's saved `inputs` can't be generated: a key code can't
 * write as an input's name, more keys than any target takes, or a literal
 * nested too deep to write out. Empty for any node that isn't a call.
 */
export function callInputsDataProblems(node: {
  type: string
  data: Readonly<Record<string, unknown>>
}): string[] {
  if (!Object.hasOwn(CALL_INPUTS_FIELDS, node.type)) return []
  const saved = savedCallInputs(node.data)
  if (!saved) return []
  const names = Object.keys(saved)
  if (names.length > MAX_CALL_INPUTS) {
    return [`sets ${names.length} inputs; a call sets at most ${MAX_CALL_INPUTS}`]
  }
  const problems: string[] = []
  for (const name of names) {
    if (!isIdentifierName(name) || INHERITED_NAMES.has(name)) {
      problems.push(
        `"${name}" can't name an input; use letters, digits, _ or $, not starting with a digit`,
      )
    } else if (nestsDeeperThan(saved[name], MAX_CALL_INPUT_DEPTH)) {
      problems.push(`"${name}" nests more than ${MAX_CALL_INPUT_DEPTH} levels deep`)
    }
  }
  return problems
}
