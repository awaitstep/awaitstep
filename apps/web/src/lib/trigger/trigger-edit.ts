import {
  inputSourceOf,
  triggerProblems,
  type HttpMethod,
  type ScheduleEntry,
  type TriggerInput,
  type TriggerInputType,
  type ValidationError,
  type WorkflowTrigger,
} from '@awaitstep/ir'

/** The rules each type takes; changing an input's type drops the ones that no longer fit. */
const RULES_BY_TYPE: Record<TriggerInputType, readonly (keyof TriggerInput)[]> = {
  string: ['enum', 'minLength', 'maxLength', 'pattern', 'format'],
  number: ['min', 'max'],
  integer: ['min', 'max'],
  boolean: [],
  object: [],
  array: ['items'],
}

const ALL_RULES = [
  'enum',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'min',
  'max',
  'items',
  'fields',
] as const

/** A fresh name for a new input: `input`, `input2`, … */
function freeName(inputs: readonly TriggerInput[]): string {
  const taken = new Set(inputs.map((input) => input.name))
  if (!taken.has('input')) return 'input'
  let n = 2
  while (taken.has(`input${n}`)) n++
  return `input${n}`
}

export function addInput(trigger: WorkflowTrigger): WorkflowTrigger {
  return {
    ...trigger,
    inputs: [...trigger.inputs, { name: freeName(trigger.inputs), type: 'string' }],
  }
}

export function removeInput(trigger: WorkflowTrigger, index: number): WorkflowTrigger {
  return { ...trigger, inputs: trigger.inputs.filter((_, i) => i !== index) }
}

/**
 * The input at `index` with `patch` applied. A key set to undefined is
 * removed, so the document never stores `"min": null`. A new type drops the
 * rules and the default the old one had.
 */
export function updateInput(
  trigger: WorkflowTrigger,
  index: number,
  patch: Partial<TriggerInput>,
): WorkflowTrigger {
  return {
    ...trigger,
    inputs: trigger.inputs.map((input, i) => {
      if (i !== index) return input
      let next: TriggerInput = { ...input, ...patch }
      if (patch.type && patch.type !== input.type) {
        const keep = new Set<string>(RULES_BY_TYPE[patch.type])
        const pruned: Record<string, unknown> = { ...next }
        for (const rule of ALL_RULES) if (!keep.has(rule)) delete pruned[rule]
        delete pruned.default
        next = pruned as unknown as TriggerInput
      }
      for (const key of Object.keys(next) as (keyof TriggerInput)[]) {
        if (next[key] === undefined) delete next[key]
      }
      return next
    }),
  }
}

/** Turns HTTP on (as a POST) or off; the inputs and schedules stay. */
export function setHttp(trigger: WorkflowTrigger, on: boolean): WorkflowTrigger {
  if (on) return trigger.http ? trigger : { ...trigger, http: { method: 'POST' } }
  const { http: _http, ...rest } = trigger
  return rest
}

export function setMethod(trigger: WorkflowTrigger, method: HttpMethod): WorkflowTrigger {
  return { ...trigger, http: { method } }
}

/** Replaces the schedules; none left removes the key. */
/**
 * The inputs a schedule must send, as a starting value: each required input
 * without a default, filled with a blank of its type for the person to change.
 */
export function inputsSkeleton(inputs: readonly TriggerInput[]): Record<string, unknown> {
  const skeleton: Record<string, unknown> = {}
  for (const input of inputs) {
    if (input.required === false || input.default !== undefined) continue
    skeleton[input.name] = blankOf(input)
  }
  return skeleton
}

function blankOf(input: TriggerInput): unknown {
  switch (input.type) {
    case 'string':
      return input.enum?.[0] ?? ''
    case 'number':
    case 'integer':
      return input.min ?? 0
    case 'boolean':
      return false
    case 'array':
      return []
    case 'object':
      return inputsSkeleton(input.fields ?? [])
  }
}

export function setSchedules(
  trigger: WorkflowTrigger,
  schedules: ScheduleEntry[] | undefined,
): WorkflowTrigger {
  if (!schedules || schedules.length === 0) {
    const { schedules: _schedules, ...rest } = trigger
    return rest
  }
  return { ...trigger, schedules }
}

/** Where the trigger's inputs come from, in words for the HTTP tab. */
export function inputsArriveIn(trigger: WorkflowTrigger): string {
  if (!trigger.http) return 'Only schedules start runs, each with its own inputs.'
  return inputSourceOf(trigger.http.method) === 'query'
    ? 'Send the inputs in the link, like ?email=a@b.co.'
    : 'Send the inputs as JSON in the request body.'
}

export type TriggerTab = 'inputs' | 'http' | 'schedule'

/** The trigger's problems grouped by the tab that can fix them. */
export function problemsByTab(trigger: WorkflowTrigger): Record<TriggerTab, ValidationError[]> {
  const grouped: Record<TriggerTab, ValidationError[]> = { inputs: [], http: [], schedule: [] }
  for (const problem of triggerProblems(trigger)) {
    // Nothing starts a run: turning HTTP on is the quickest fix.
    if (problem.path === 'trigger') grouped.http.push(problem)
    else if (problem.path.startsWith('trigger.schedules')) grouped.schedule.push(problem)
    else grouped.inputs.push(problem)
  }
  return grouped
}

/** The problems of the input at `index` (its rules, name and default), as messages. */
export function inputProblems(problems: readonly ValidationError[], index: number): string[] {
  const prefix = `trigger.inputs.${index}`
  return problems
    .filter((problem) => problem.path === prefix || problem.path.startsWith(`${prefix}.`))
    .map((problem) => problem.message)
}

/** A typed rule value from a text field: blank clears it, text that is not a number is ignored. */
export function numberFromText(text: string): number | undefined | null {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

/**
 * A default from what was typed, read as the input's type: blank clears it,
 * text that does not fit is returned as is so the save check names it.
 */
export function defaultFromText(type: TriggerInputType, text: string): unknown {
  if (text.trim() === '') return undefined
  if (type === 'string') return text
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** A default as shown in its text field. */
export function defaultToText(value: unknown): string {
  if (value === undefined) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** JSON with object keys sorted: equal triggers compare equal however their keys were ordered. */
function sortedJson(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  )
}

/** Whether two triggers are the same settings (none and none included). */
export function sameTrigger(
  a: WorkflowTrigger | null | undefined,
  b: WorkflowTrigger | null | undefined,
): boolean {
  return sortedJson(a) === sortedJson(b)
}
