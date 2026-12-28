import { RE2JS } from 're2js'
import { isIdentifierName } from '../identifiers.js'
import {
  handlerSuppliesParams,
  sameSchedule,
  scheduleOf,
  scheduleProblemIn,
  type Schedule,
} from '../schedule/entry.js'
import type { HttpMethod, ValidationError, WorkflowTrigger } from '../types.js'
import { validateInputs, type TriggerInput, type TriggerInputShape } from './inputs.js'

/** What a new workflow or function starts with: HTTP on, a POST with any body, no schedule. */
export const DEFAULT_TRIGGER: WorkflowTrigger = { inputs: [], http: { method: 'POST' } }

/** The methods an HTTP trigger can answer. */
export const TRIGGER_METHODS = ['POST', 'GET', 'PUT', 'PATCH', 'DELETE'] as const

/** Methods whose inputs come from the query string rather than a JSON body. */
const QUERY_METHODS: ReadonlySet<HttpMethod> = new Set(['GET', 'DELETE'])

/** Where an HTTP trigger with this method reads its inputs. */
export function inputSourceOf(method: HttpMethod): 'body' | 'query' {
  return QUERY_METHODS.has(method) ? 'query' : 'body'
}

/** The npm packages a bundle with a trigger needs: the validator's zod and re2js. */
export const TRIGGER_DEPENDENCIES: Readonly<Record<string, string>> = {
  zod: '^4.6.7',
  re2js: '^2.10.0',
}

/**
 * Why the project's own dependencies can't serve the trigger's validator, or
 * null: the validator needs the same major of each package it uses, and the
 * project's pinned range wins.
 */
export function triggerDependencyProblem(
  dependencies: Readonly<Record<string, string>> | undefined,
): string | null {
  for (const [name, needed] of Object.entries(TRIGGER_DEPENDENCIES)) {
    const range = dependencies?.[name]?.trim()
    const major = needed.replace(/^\^/, '').split('.')[0]!
    if (range === undefined || new RegExp(`^[\\^~]?${major}(\\.|$)`).test(range)) continue
    return `The Trigger node checks inputs with ${name} ${major}, and this workflow asks for ${name} ${range}. Use a ${name} ${major} range, or remove the Trigger node.`
  }
  return null
}

/** The schedules a trigger declares, each read with its defaults. */
export function triggerSchedules(trigger: WorkflowTrigger | undefined): Schedule[] {
  return (trigger?.schedules ?? []).map(scheduleOf)
}

/**
 * Names an object already answers to (`toString`, `constructor`, …): an input
 * named so would read the inherited value when the request leaves it out.
 */
export const INHERITED_NAMES: ReadonlySet<string> = new Set(
  Object.getOwnPropertyNames(Object.prototype),
)

/** How deep lists and objects may nest inside one input. */
export const MAX_INPUT_DEPTH = 8

/**
 * How many characters a trigger's patterns may hold in all. Each pattern is
 * compiled when the trigger is saved and when its inputs are checked, and a
 * pattern's compile grows with what it expands to: this keeps one save, and
 * one check, to a fraction of a second.
 */
export const MAX_PATTERN_CHARACTERS = 1000

/**
 * Why a posted trigger is too large to check, or null: inputs nested too deep,
 * or patterns too long in all. Walked without recursion, before the schema
 * (which recurses, and compiles nothing) ever sees it.
 */
export function triggerSizeProblem(trigger: unknown): ValidationError | null {
  const inputs = (trigger as { inputs?: unknown } | null | undefined)?.inputs
  if (!Array.isArray(inputs)) return null
  const stack: Array<{ shape: unknown; depth: number }> = inputs.map((shape) => ({
    shape,
    depth: 1,
  }))
  let patternCharacters = 0
  while (stack.length > 0) {
    const { shape, depth } = stack.pop()!
    if (shape === null || typeof shape !== 'object') continue
    if (depth > MAX_INPUT_DEPTH) {
      return {
        path: 'trigger.inputs',
        message: `Inputs nest more than ${MAX_INPUT_DEPTH} levels deep`,
      }
    }
    const { items, fields, pattern } = shape as {
      items?: unknown
      fields?: unknown
      pattern?: unknown
    }
    if (typeof pattern === 'string') patternCharacters += pattern.length
    if (patternCharacters > MAX_PATTERN_CHARACTERS) {
      return {
        path: 'trigger.inputs',
        message: `The inputs' patterns hold more than ${MAX_PATTERN_CHARACTERS} characters in all; shorten or drop some`,
      }
    }
    if (items !== undefined) stack.push({ shape: items, depth: depth + 1 })
    if (Array.isArray(fields))
      for (const field of fields) stack.push({ shape: field, depth: depth + 1 })
  }
  return null
}

function shapeProblems(
  shape: TriggerInputShape,
  path: string,
  label: string,
  errors: ValidationError[],
): void {
  const add = (message: string) => errors.push({ path, message: `${label}: ${message}` })
  const isString = shape.type === 'string'
  const isNumber = shape.type === 'number' || shape.type === 'integer'
  const stringRules = ['enum', 'minLength', 'maxLength', 'pattern', 'format'] as const
  for (const rule of stringRules) {
    if (shape[rule] !== undefined && !isString) add(`"${rule}" only applies to text`)
  }
  for (const rule of ['min', 'max'] as const) {
    if (shape[rule] !== undefined && !isNumber) add(`"${rule}" only applies to numbers`)
  }
  if (shape.items !== undefined && shape.type !== 'array') add('"items" only applies to lists')
  if (shape.fields !== undefined && shape.type !== 'object') add('"fields" only applies to objects')
  if (shape.enum !== undefined && shape.enum.length === 0) add('list at least one allowed value')
  if (
    shape.enum !== undefined &&
    (['format', 'minLength', 'maxLength', 'pattern'] as const).some(
      (rule) => shape[rule] !== undefined,
    )
  ) {
    add('allowed values replace the other text rules; remove those')
  }
  if (shape.pattern !== undefined) {
    try {
      RE2JS.compile(shape.pattern)
    } catch {
      add(
        `"${shape.pattern}" is not a pattern this can check (lookarounds and backreferences aren't supported)`,
      )
    }
  }
  if (
    shape.minLength !== undefined &&
    shape.maxLength !== undefined &&
    shape.minLength > shape.maxLength
  ) {
    add('the shortest length is over the longest')
  }
  if (shape.min !== undefined && shape.max !== undefined && shape.min > shape.max) {
    add('the minimum is over the maximum')
  }
  if (shape.items) shapeProblems(shape.items, `${path}.items`, `${label} item`, errors)
  if (shape.fields) inputListProblems(shape.fields, `${path}.fields`, errors, `${label}.`)
}

function inputListProblems(
  inputs: readonly TriggerInput[],
  path: string,
  errors: ValidationError[],
  prefix = '',
): void {
  const seen = new Set<string>()
  inputs.forEach((input, index) => {
    const at = `${path}.${index}`
    const label = `Input "${prefix}${input.name}"`
    if (!isIdentifierName(input.name)) {
      errors.push({
        path: `${at}.name`,
        message: `Input "${prefix}${input.name}": use letters, digits, _ or $, not starting with a digit`,
      })
    } else if (seen.has(input.name)) {
      errors.push({ path: `${at}.name`, message: `${label} is declared twice` })
    } else if (INHERITED_NAMES.has(input.name)) {
      errors.push({
        path: `${at}.name`,
        message: `${label}: every object already has "${input.name}"; pick another name`,
      })
    } else if (prefix === '' && input.name === 'instanceId') {
      errors.push({
        path: `${at}.name`,
        message: `${label}: "instanceId" names the run it starts; pick another name`,
      })
    }
    seen.add(input.name)
    const before = errors.length
    shapeProblems(input, at, label, errors)
    // A default fills an absent value, so a required input could never use one.
    if (input.default !== undefined && input.required !== false) {
      errors.push({
        path: `${at}.default`,
        message: `${label}: a required input takes no default; make it optional to use one`,
      })
    }
    // A default must pass its own rules, or every run that leans on it fails.
    if (errors.length === before && input.default !== undefined) {
      const { default: _default, ...rest } = input
      const checked = validateInputs([{ ...rest, required: true }], { [input.name]: input.default })
      if (!checked.ok) {
        errors.push({
          path: `${at}.default`,
          message: `${label}: the default breaks its own rules (${checked.fields[0]!.message})`,
        })
      }
    }
  })
}

/** Why a Trigger node with HTTP off and no schedules can't be saved. */
export const NO_WAY_TO_START_MESSAGE =
  'The Trigger node starts nothing: turn on HTTP or add a schedule'

/** Everything wrong with a trigger, as save would refuse it. */
export function triggerProblems(trigger: WorkflowTrigger): ValidationError[] {
  // Before anything compiles a pattern: the editor runs these checks as you type.
  const tooLarge = triggerSizeProblem(trigger)
  if (tooLarge) return [tooLarge]
  const errors: ValidationError[] = []
  // Refused here, so every saved version (and every deploy) has a way to start.
  if (!trigger.http && (trigger.schedules ?? []).length === 0) {
    errors.push({ path: 'trigger', message: NO_WAY_TO_START_MESSAGE })
  }
  inputListProblems(trigger.inputs, 'trigger.inputs', errors)

  if (trigger.http && inputSourceOf(trigger.http.method) === 'query') {
    trigger.inputs.forEach((input, index) => {
      if (input.type === 'object' || input.type === 'array') {
        errors.push({
          path: `trigger.inputs.${index}.type`,
          message: `Input "${input.name}": a ${trigger.http!.method} request sends its inputs in the URL, which can't carry ${input.type === 'object' ? 'an object' : 'a list'}; use POST`,
        })
      }
    })
  }

  // The inputs must be sound before schedule params can be checked against them.
  const inputsSound = errors.length === 0
  const seen: Schedule[] = []
  ;(trigger.schedules ?? []).forEach((entry, index) => {
    const path = `trigger.schedules.${index}`
    const problem = scheduleProblemIn(entry)
    if (problem) {
      errors.push({ path, message: `Schedule ${index + 1}: ${problem}` })
      return
    }
    const schedule = scheduleOf(entry)
    if (seen.some((known) => sameSchedule(known, schedule))) {
      errors.push({ path, message: `Schedule ${index + 1}: "${schedule.cron}" is listed twice` })
      return
    }
    seen.push(schedule)
    if (handlerSuppliesParams(entry)) {
      // `runTrigger` checks each run's inputs instead. Params here would never be used.
      if (schedule.params !== undefined) {
        errors.push({
          path: `${path}.params`,
          message: `Schedule ${index + 1}: its inputs come from the handler, so leave its params out`,
        })
      }
      return
    }
    if (!inputsSound) return
    const checked = validateInputs(trigger.inputs, schedule.params)
    if (!checked.ok) {
      for (const field of checked.fields) {
        const message =
          field.message === 'Required'
            ? `its runs need "${field.path}"`
            : `${field.path ? `"${field.path}"` : 'its inputs'}: ${field.message.toLowerCase()}`
        errors.push({
          path: `${path}.params${field.path ? `.${field.path}` : ''}`,
          message: `Schedule ${index + 1}: ${message}`,
        })
      }
    }
  })
  return errors
}

function shapeType(shape: TriggerInputShape, indent: string): string {
  switch (shape.type) {
    case 'string':
      return shape.enum && shape.enum.length > 0
        ? shape.enum.map((value) => JSON.stringify(value)).join(' | ')
        : 'string'
    case 'number':
    case 'integer':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'array': {
      const item = shape.items ? shapeType(shape.items, indent) : 'unknown'
      return /[ |]/.test(item) ? `Array<${item}>` : `${item}[]`
    }
    case 'object':
      return shape.fields && shape.fields.length > 0
        ? objectType(shape.fields, indent)
        : 'Record<string, unknown>'
  }
}

function objectType(inputs: readonly TriggerInput[], indent: string): string {
  const inner = `${indent}  `
  const lines = inputs.map((input) => {
    // A default fills an absent value, so the field is always there.
    const optional = input.required === false && input.default === undefined ? '?' : ''
    return `${inner}${input.name}${optional}: ${shapeType(input, inner)};`
  })
  return `{\n${lines.join('\n')}\n${indent}}`
}

/**
 * The inputs as a TypeScript type's body, for generated code:
 * `{ email: string; count: number }`. Without inputs, any JSON body.
 */
export function inputsTypeSource(inputs: readonly TriggerInput[]): string {
  return inputs.length === 0 ? 'Record<string, any>' : objectType(inputs, '')
}
