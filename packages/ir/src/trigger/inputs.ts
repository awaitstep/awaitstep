import { RE2JS } from 're2js'
import { z } from 'zod'

// A workflow's inputs: a plain, serialisable description the canvas edits,
// checked here with zod. This file is also emitted verbatim into every bundle
// whose workflow has a trigger (as `awaitstep/inputs.ts`), so the deployed
// worker, the API and the canvas run the same rules. It imports nothing but
// zod and re2js, and neither leaves it: callers see `{ path, message }`.
// Patterns run on re2js, in time linear in the value, and only on bounded
// text: up to MAX_PATTERN_TEXT characters a value, MAX_PATTERN_TEXT_PER_CHECK
// in one check. A person's pattern can't stall the API, a browser or the
// worker, whatever it is sent.

export type TriggerInputType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array'

export type TriggerInputFormat = 'email' | 'url' | 'uuid' | 'datetime'

/** One value a workflow takes, and the rules it must meet. */
export interface TriggerInputShape {
  type: TriggerInputType
  /** Absent means required. */
  required?: boolean
  /** Used when the value is absent; only on an input that isn't required. */
  default?: unknown
  /** string: the values allowed. */
  enum?: string[]
  /** string */
  minLength?: number
  maxLength?: number
  pattern?: string
  format?: TriggerInputFormat
  /** number / integer */
  min?: number
  max?: number
  /** array: what each item is. */
  items?: TriggerInputShape
  /** object: its fields. */
  fields?: TriggerInput[]
}

export interface TriggerInput extends TriggerInputShape {
  /** A JavaScript identifier; the value arrives as `params.<name>`. */
  name: string
}

/** Where the values were read from: a JSON body as sent, or a query string, whose values are text. */
export type InputSource = 'body' | 'query'

export interface InputProblem {
  /** Dotted path to the value (`email`, `items.0.sku`); empty for the whole body. */
  path: string
  message: string
}

export type InputsResult = { ok: true; params: unknown } | { ok: false; fields: InputProblem[] }

const REQUIRED = 'Required'

function requiredMessage(issue: { input?: unknown }): string | undefined {
  return issue.input === undefined ? REQUIRED : undefined
}

/** The longest text checked against a pattern: a longer value is refused unread. */
export const MAX_PATTERN_TEXT = 1000

/** The most text one check matches against patterns, across every value it reads. */
export const MAX_PATTERN_TEXT_PER_CHECK = 10_000

// What is left of the current check's allowance. A check runs synchronously,
// start to end, so one counter serves every check in turn.
let patternTextLeft = MAX_PATTERN_TEXT_PER_CHECK

function stringSchema(input: TriggerInputShape): z.ZodType {
  if (input.enum && input.enum.length > 0) {
    return z.enum(input.enum as [string, ...string[]], { error: requiredMessage })
  }
  let schema: z.ZodString | z.ZodStringFormat
  switch (input.format) {
    case 'email':
      schema = z.email({ error: requiredMessage })
      break
    case 'url':
      // Web addresses only: `javascript:` and other schemes are refused.
      schema = z.url({ protocol: /^https?$/, error: requiredMessage })
      break
    case 'uuid':
      schema = z.uuid({ error: requiredMessage })
      break
    case 'datetime':
      schema = z.iso.datetime({ offset: true, error: requiredMessage })
      break
    default:
      schema = z.string({ error: requiredMessage })
  }
  // A length refused stops the checks after it: the pattern never reads that text.
  if (input.minLength !== undefined) schema = schema.min(input.minLength, { abort: true })
  if (input.maxLength !== undefined) schema = schema.max(input.maxLength, { abort: true })
  if (input.pattern === undefined) return schema
  const pattern = RE2JS.compile(input.pattern)
  const mismatch = `Must match ${input.pattern}`
  return schema.superRefine((value, ctx) => {
    if (value.length > MAX_PATTERN_TEXT) {
      ctx.addIssue({
        code: 'custom',
        message: `Too long to check against its pattern: up to ${MAX_PATTERN_TEXT} characters`,
      })
      return
    }
    patternTextLeft -= value.length
    if (patternTextLeft < 0) {
      ctx.addIssue({ code: 'custom', message: 'Too much text to check against patterns at once' })
      return
    }
    if (!pattern.matcher(value).find()) ctx.addIssue({ code: 'custom', message: mismatch })
  })
}

function numberSchema(input: TriggerInputShape): z.ZodType {
  let schema = z.number({ error: requiredMessage })
  if (input.type === 'integer') schema = schema.int()
  if (input.min !== undefined) schema = schema.min(input.min)
  if (input.max !== undefined) schema = schema.max(input.max)
  return schema
}

/** A query value is text: read it as the type asks, and leave anything else for zod to refuse. */
function fromText(type: TriggerInputType, value: unknown): unknown {
  if (Array.isArray(value)) value = value[value.length - 1]
  if (typeof value !== 'string') return value
  // An empty value (`?limit=`) is no value, so an optional one counts as not sent.
  if (type !== 'string' && value.trim() === '') return undefined
  if (type === 'number' || type === 'integer') {
    const trimmed = value.trim()
    const parsed = Number(trimmed)
    return Number.isNaN(parsed) ? value : parsed
  }
  if (type === 'boolean') {
    if (value === 'true' || value === '1') return true
    if (value === 'false' || value === '0') return false
  }
  return value
}

function valueSchema(input: TriggerInputShape, source: InputSource): z.ZodType {
  let schema: z.ZodType
  switch (input.type) {
    case 'string':
      schema = stringSchema(input)
      break
    case 'number':
    case 'integer':
      schema = numberSchema(input)
      break
    case 'boolean':
      schema = z.boolean({ error: requiredMessage })
      break
    case 'array':
      schema = z.array(input.items ? valueSchema(input.items, 'body') : z.unknown(), {
        error: requiredMessage,
      })
      break
    case 'object':
      schema =
        input.fields && input.fields.length > 0
          ? objectSchema(input.fields, 'body')
          : z.record(z.string(), z.unknown(), { error: requiredMessage })
      break
  }
  let result: z.ZodType = schema
  // An optional value sent as null is taken as not sent, default or not. Each
  // value gets its own copy of a default: an object one is never shared.
  const absentIfNull = (value: unknown) => (value === null ? undefined : value)
  if (input.default !== undefined) {
    const fallback = input.default
    result = z.preprocess(
      absentIfNull,
      schema.default(() => structuredClone(fallback) as never),
    )
  } else if (input.required === false) {
    result = z.preprocess(absentIfNull, schema.optional())
  }
  // A query value is text, read as the type asks before anything else, so an
  // empty one reaches the default or the optional as not sent.
  if (source === 'query') {
    const type = input.type
    result = z.preprocess((value) => fromText(type, value), result)
  }
  return result
}

function objectSchema(inputs: readonly TriggerInput[], source: InputSource): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const input of inputs) shape[input.name] = valueSchema(input, source)
  return z.object(shape, {
    error: (issue) => (issue.input === undefined ? REQUIRED : 'Expected a JSON object'),
  })
}

const built = new WeakMap<readonly TriggerInput[], Partial<Record<InputSource, z.ZodType>>>()

function schemaFor(inputs: readonly TriggerInput[], source: InputSource): z.ZodType {
  let bySource = built.get(inputs)
  if (!bySource) {
    bySource = {}
    built.set(inputs, bySource)
  }
  return (bySource[source] ??= objectSchema(inputs, source))
}

/**
 * Checks a body or query against the declared inputs. With none declared, the
 * value passes as it is: a workflow that names no inputs takes any payload.
 * Values not declared are dropped; defaults fill what is absent.
 */
export function validateInputs(
  inputs: readonly TriggerInput[],
  value: unknown,
  source: InputSource = 'body',
): InputsResult {
  if (inputs.length === 0) return { ok: true, params: value }
  patternTextLeft = MAX_PATTERN_TEXT_PER_CHECK
  const parsed = schemaFor(inputs, source).safeParse(value === undefined ? {} : value)
  if (parsed.success) return { ok: true, params: parsed.data }
  return {
    ok: false,
    fields: parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  }
}
