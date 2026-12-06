import { RE2JS } from 're2js'
import { z } from 'zod'

// A workflow's inputs: a plain, serialisable description the canvas edits,
// checked here with zod. This file is also emitted verbatim into every bundle
// whose workflow has a trigger (as `awaitstep/inputs.ts`), so the deployed
// worker, the API and the canvas run the same rules. It imports nothing but
// zod and re2js, and neither leaves it: callers see `{ path, message }`.
// Patterns run on re2js, in time linear in the value: a person's pattern
// can't stall the API, a browser or the worker, whatever it is sent.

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
  if (input.minLength !== undefined) schema = schema.min(input.minLength)
  if (input.maxLength !== undefined) schema = schema.max(input.maxLength)
  if (input.pattern === undefined) return schema
  const pattern = RE2JS.compile(input.pattern)
  return schema.refine((value) => pattern.matcher(value).find(), `Must match ${input.pattern}`)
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
  if (input.default !== undefined) result = schema.default(input.default as never)
  else if (input.required === false) {
    // An optional value sent as null is taken as not sent.
    result = z.preprocess((value) => (value === null ? undefined : value), schema.optional())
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
