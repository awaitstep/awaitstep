import {
  callInputProblems,
  isCallInputExpression,
  isRequiredInput,
  savedCallInputs,
  type TriggerInput,
  type TriggerInputShape,
} from '@awaitstep/ir'

/** How a call node's inputs are set: one value per input, or one block of code. */
export type CallInputsMode = 'form' | 'code'

/**
 * How a call to a target that declares inputs is set: as a form once it has
 * `inputs`, as code while its code field holds some, and a form otherwise
 * (nothing written yet).
 */
export function callInputsMode(
  data: Readonly<Record<string, unknown>>,
  codeField: string,
): CallInputsMode {
  if (savedCallInputs(data)) return 'form'
  const code = data[codeField]
  return typeof code === 'string' && code.trim() !== '' ? 'code' : 'form'
}

/**
 * The writes that switch a call to `mode`: a form starts empty, keeping the
 * code (unused, until switched back); code drops the form's values and, with
 * nothing written there yet, starts from an empty object so it stays code.
 */
export function callInputsModeWrites(
  data: Readonly<Record<string, unknown>>,
  codeField: string,
  mode: CallInputsMode,
): [field: string, value: unknown][] {
  if (mode === 'form') return [['inputs', {}]]
  const code = data[codeField]
  const empty = typeof code !== 'string' || code.trim() === ''
  return empty
    ? [
        ['inputs', undefined],
        [codeField, '{}'],
      ]
    : [['inputs', undefined]]
}

/** The text an input's box shows for its saved value. */
export function inputText(value: unknown): string {
  if (value === undefined) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/**
 * The value an input's typed text is saved as: text as typed for a text
 * input or an expression, else the JSON it spells (`3`, `true`, `["a"]`).
 * Text that spells none is kept as typed, for the check to flag. Empty is
 * left out.
 */
export function inputValue(text: string, input: TriggerInputShape): unknown {
  if (text.trim() === '') return undefined
  if (input.type === 'string' || isCallInputExpression(text)) return text
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/** `inputs` with one input's value set, every other kept; undefined removes it. */
export function withInput(inputs: unknown, name: string, value: unknown): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(savedCallInputs({ inputs }) ?? {}) }
  if (value === undefined) delete next[name]
  else next[name] = value
  return next
}

const TYPE_LABELS: Record<TriggerInputShape['type'], string> = {
  string: 'Text',
  number: 'Number',
  integer: 'Whole number',
  boolean: 'true or false',
  object: 'Object, as JSON',
  array: 'List, as JSON',
}

/** An input's help line: its type and rules, and its default when it has one. */
export function inputHint(input: TriggerInputShape): string {
  const parts = [input.enum?.length ? `One of ${input.enum.join(', ')}` : TYPE_LABELS[input.type]]
  if (input.format) parts.push(input.format)
  if (input.min !== undefined) parts.push(`at least ${input.min}`)
  if (input.max !== undefined) parts.push(`at most ${input.max}`)
  if (input.minLength !== undefined) parts.push(`${input.minLength}+ characters`)
  if (input.maxLength !== undefined) parts.push(`up to ${input.maxLength} characters`)
  if (input.default !== undefined) parts.push(`Default ${inputText(input.default)}`)
  return parts.join(' · ')
}

/** What an input's empty box suggests: its default, else a value or an expression. */
export function inputPlaceholder(input: TriggerInputShape): string {
  return input.default !== undefined ? inputText(input.default) : 'A value or {{step.field}}'
}

export { isRequiredInput }

/** What the form flags: a message per declared input, and the names the target doesn't take. */
export interface CallInputsCheck {
  byName: Record<string, string>
  unknown: string[]
}

/** The form's problems, as `callInputProblems` finds them (what a save warns about). */
export function checkCallInputs(
  inputs: Readonly<Record<string, unknown>>,
  declared: readonly TriggerInput[],
): CallInputsCheck {
  const byName: Record<string, string> = Object.create(null) as Record<string, string>
  const unknown: string[] = []
  for (const problem of callInputProblems(inputs, declared)) {
    if (problem.kind === 'unknown') unknown.push(problem.name)
    else byName[problem.name] = problem.message
  }
  return { byName, unknown }
}
