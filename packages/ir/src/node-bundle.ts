import { z } from 'zod'
import type { NodeDefinition, Provider } from './node-definition.js'
import { configFields, normalizeConfigSchema, RESERVED_TAB_IDS } from './field-visibility.js'
import { MAX_STEP_TIMEOUT_TEXT, stepTimeoutProblem } from './workflow-rules.js'

export interface NodeBundle {
  definition: NodeDefinition
  templates: Partial<Record<Provider, string>>
  bundledAt: string
  checksum: string
}

const fieldTypeSchema = z.enum([
  'string',
  'number',
  'boolean',
  'select',
  'multiselect',
  'secret',
  'code',
  'json',
  'expression',
  'textarea',
])

// A read ignores keys it does not know yet inside a tab or field (a newer
// registry's field hint), so an older client still loads the node. A node
// being written is held to the keys below (`authoredNodeDefinitionSchema`),
// so a misspelt `showWhen` is refused instead of dropped. The top-level
// definition is strict either way.
const fieldValidationSchema = z.object({
  min: z.number().optional(),
  max: z.number().optional(),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
  pattern: z.string().optional(),
  format: z.enum(['email', 'url', 'uuid', 'date', 'date-time', 'duration']).optional(),
})

/**
 * How large a node's settings may be. Visibility is worked out for every node
 * on each save, check and deploy, so these keep a published node from making
 * that slow. The largest built-in or registry node uses a fraction of each.
 */
export const MAX_CONFIG_TABS = 12
export const MAX_CONFIG_FIELDS = 100
/** The most options a select may offer, and so the most values a `showWhen` may list. */
export const MAX_FIELD_OPTIONS = 100

const showWhenSchema = z.object({
  field: z.string().min(1),
  in: z
    .array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .max(MAX_FIELD_OPTIONS, `a showWhen lists at most ${MAX_FIELD_OPTIONS} values`),
})

const configFieldSchema = z.object({
  type: fieldTypeSchema,
  label: z.string(),
  description: z.string().optional(),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  placeholder: z.string().optional(),
  language: z.enum(['sql', 'json']).optional(),
  flatObject: z.boolean().optional(),
  showWhen: showWhenSchema.optional(),
  options: z
    .array(z.string())
    .max(MAX_FIELD_OPTIONS, `a select offers at most ${MAX_FIELD_OPTIONS} options`)
    .optional(),
  control: z.string().max(64).optional(),
  envVarName: z.string().optional(),
  validation: fieldValidationSchema.optional(),
})

/**
 * A key that would change an object's prototype or shadow its constructor
 * instead of naming a value. A node's tab and field names come from
 * node.json, so they are refused rather than read.
 */
export function isUnsafeObjectKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype'
}

/**
 * Tab and field names in a configSchema as written that `isUnsafeObjectKey`
 * refuses. Checked on the raw value: a record parse drops `__proto__` without
 * a word, so the field would vanish instead of being refused.
 */
function unsafeConfigKeyIssues(raw: unknown, ctx: z.RefinementCtx): void {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return
  for (const [tabId, tab] of Object.entries(raw)) {
    if (isUnsafeObjectKey(tabId)) {
      ctx.addIssue({ code: 'custom', path: [tabId], message: `"${tabId}" is not a safe name` })
      continue
    }
    const fields =
      tab !== null && typeof tab === 'object' ? (tab as { fields?: unknown }).fields : null
    if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) continue
    for (const fieldId of Object.keys(fields)) {
      if (isUnsafeObjectKey(fieldId)) {
        ctx.addIssue({
          code: 'custom',
          path: [tabId, 'fields', fieldId],
          message: `"${fieldId}" is not a safe name`,
        })
      }
    }
  }
}

const configTabSchema = z.object({
  label: z.string().min(1),
  fields: z.record(z.string(), configFieldSchema),
})

const KNOWN_TAB_KEYS = new Set(Object.keys(configTabSchema.shape))
const KNOWN_FIELD_KEYS = new Set(Object.keys(configFieldSchema.shape))
const KNOWN_NESTED_KEYS: Record<string, Set<string>> = {
  showWhen: new Set(Object.keys(showWhenSchema.shape)),
  validation: new Set(Object.keys(fieldValidationSchema.shape)),
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Keys a node author wrote inside a tab or field that the schema does not
 * know, such as `showwhen` or `requird`. A read drops them; a written node is
 * refused with each one named. A flat pre-tabs schema is checked field by field.
 */
function unknownConfigKeyIssues(raw: unknown, ctx: z.RefinementCtx): void {
  if (!isPlainObject(raw)) return
  const flat = !Object.values(raw).some((value) => isPlainObject(value) && 'fields' in value)
  const tabs: [string[], Record<string, unknown>][] = flat
    ? [[[], raw]]
    : Object.entries(raw).flatMap(([tabId, tab]) => {
        if (isUnsafeObjectKey(tabId) || !isPlainObject(tab)) return []
        for (const key of Object.keys(tab)) {
          if (!KNOWN_TAB_KEYS.has(key)) {
            ctx.addIssue({ code: 'custom', path: [tabId, key], message: `unknown key "${key}"` })
          }
        }
        return isPlainObject(tab.fields) ? [[[tabId, 'fields'], tab.fields]] : []
      })
  for (const [prefix, fields] of tabs) {
    for (const [fieldId, field] of Object.entries(fields)) {
      if (isUnsafeObjectKey(fieldId) || !isPlainObject(field)) continue
      for (const [key, value] of Object.entries(field)) {
        const path = [...prefix, fieldId, key]
        if (!KNOWN_FIELD_KEYS.has(key)) {
          ctx.addIssue({ code: 'custom', path, message: `unknown key "${key}"` })
          continue
        }
        const nested = KNOWN_NESTED_KEYS[key]
        if (!nested || !isPlainObject(value)) continue
        for (const inner of Object.keys(value)) {
          if (!nested.has(inner)) {
            ctx.addIssue({
              code: 'custom',
              path: [...path, inner],
              message: `unknown key "${inner}"`,
            })
          }
        }
      }
    }
  }
}

/**
 * A node's tabs, and the rules a definition must keep: no tab takes a name
 * these rules add (Retries, Output), a field name appears on one tab only,
 * and a `showWhen` names a field the node declares (and a value that field
 * offers, when it is a select).
 */
function configSchemaIssues(
  tabs: Record<string, z.infer<typeof configTabSchema>>,
  ctx: z.RefinementCtx,
): void {
  const fieldTabs = new Map<string, string>()
  const tabCount = Object.keys(tabs).length
  if (tabCount > MAX_CONFIG_TABS) {
    ctx.addIssue({
      code: 'custom',
      path: [],
      message: `a node has at most ${MAX_CONFIG_TABS} tabs; this one has ${tabCount}`,
    })
  }
  const fieldCount = Object.values(tabs).reduce(
    (sum, tab) => sum + Object.keys(tab.fields).length,
    0,
  )
  if (fieldCount > MAX_CONFIG_FIELDS) {
    ctx.addIssue({
      code: 'custom',
      path: [],
      message: `a node has at most ${MAX_CONFIG_FIELDS} fields; this one has ${fieldCount}`,
    })
  }
  for (const tabId of RESERVED_TAB_IDS) {
    if (Object.hasOwn(tabs, tabId)) {
      ctx.addIssue({
        code: 'custom',
        path: [tabId],
        message: `"${tabId}" is reserved for a tab these rules add; rename the tab`,
      })
    }
  }
  for (const [tabId, tab] of Object.entries(tabs)) {
    // A custom or registry tab always holds fields. An empty tab a feature
    // draws itself (a Branch's Paths) belongs to a built-in definition, which
    // this schema does not parse.
    if (Object.keys(tab.fields).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: [tabId],
        message: 'a tab must hold at least one field',
      })
    }
    for (const fieldId of Object.keys(tab.fields)) {
      const taken = fieldTabs.get(fieldId)
      if (taken !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [tabId, 'fields', fieldId],
          message: `"${fieldId}" is already a field on tab "${taken}"; field names must be unique across tabs`,
        })
      } else {
        fieldTabs.set(fieldId, tabId)
      }
    }
  }
  const fields = configFields(tabs)
  for (const [tabId, tab] of Object.entries(tabs)) {
    for (const [fieldId, field] of Object.entries(tab.fields)) {
      const showWhen = field.showWhen
      if (!showWhen) continue
      const other = Object.hasOwn(fields, showWhen.field) ? fields[showWhen.field] : undefined
      if (!other) {
        ctx.addIssue({
          code: 'custom',
          path: [tabId, 'fields', fieldId, 'showWhen', 'field'],
          message: `names "${showWhen.field}", which is not a field on this node`,
        })
        continue
      }
      if (other.options === undefined) continue
      const offered = new Set(other.options)
      for (const [index, value] of showWhen.in.entries()) {
        if (typeof value !== 'string' || !offered.has(value)) {
          ctx.addIssue({
            code: 'custom',
            path: [tabId, 'fields', fieldId, 'showWhen', 'in', index],
            message: `"${String(value)}" is not an option of "${showWhen.field}"`,
          })
        }
      }
    }
  }
}

const outputFieldTypeSchema = z.enum(['string', 'number', 'boolean', 'object', 'array', 'null'])

const outputFieldSchema: z.ZodType = z.lazy(() =>
  z
    .object({
      type: outputFieldTypeSchema,
      description: z.string().optional(),
      nullable: z.boolean().optional(),
      items: outputFieldSchema.optional(),
      properties: z.record(z.string(), outputFieldSchema).optional(),
    })
    .strict(),
)

const categorySchema = z.enum([
  'Payments',
  'Email',
  'Messaging',
  'Database',
  'Storage',
  'AI',
  'Authentication',
  'HTTP',
  'Scheduling',
  'Notifications',
  'Data',
  'Utilities',
  'Control Flow',
  'Internal',
  'CRM',
  'Analytics',
  'Developer Tools',
  'Project Management',
  'E-commerce',
  'Customer Support',
  'Forms',
])

/**
 * JSON with object keys sorted at every depth, so a checksum depends on the
 * definition's content rather than the order its keys were merged in.
 */
export function stableStringify(value: unknown): string {
  function canonical(input: unknown): unknown {
    if (Array.isArray(input)) return input.map(canonical)
    if (input !== null && typeof input === 'object') {
      const output: Record<string, unknown> = Object.create(null)
      for (const key of Object.keys(input as Record<string, unknown>).sort()) {
        if (isUnsafeObjectKey(key)) {
          throw new Error(`Unsafe object key in checksum input: ${key}`)
        }
        const entry = (input as Record<string, unknown>)[key]
        if (entry !== undefined) output[key] = canonical(entry)
      }
      return output
    }
    return input
  }
  return JSON.stringify(canonical(value))
}

/**
 * The bytes the registry index's `checksum` is computed over, for releases
 * that predate `nodeBundleChecksumInput`: the definition exactly as its
 * `node.json` is written (raw, in its own key order — not schema-parsed) and
 * the templates by provider. The index keeps this checksum so those releases
 * still verify installs; current clients check `stableChecksum`.
 */
export function legacyNodeBundleChecksumInput(
  definition: unknown,
  templates: Partial<Record<Provider, string>>,
): string {
  return JSON.stringify({ definition, templates })
}

/**
 * The exact bytes a registry bundle checksum is computed over (the index's
 * `stableChecksum`): the definition as its `node.json` is written, not as the
 * schema parses it. Parsing drops keys a newer registry adds and turns a flat
 * `configSchema` into one tab, so a parsed copy would not match the index.
 */
export function nodeBundleChecksumInput(
  definition: unknown,
  templates: Partial<Record<Provider, string>>,
): string {
  return stableStringify({ definition, templates })
}

const providerSchema = z.string().regex(/^[a-z][a-z0-9-]*$/)

const runtimeHintsSchema = z
  .object({
    defaultTimeout: z
      .string()
      .refine((value) => stepTimeoutProblem(value) === null, {
        message: `defaultTimeout must be a duration like "30 seconds", at most ${MAX_STEP_TIMEOUT_TEXT}`,
      })
      .optional(),
    defaultRetries: z.number().optional(),
    idempotent: z.boolean().optional(),
    streaming: z.boolean().optional(),
  })
  .strict()

/**
 * Field names a template node's placement keeps for itself: how it runs
 * (`inline`) and whether a function returns it (`export`, `exportAs`).
 * Codegen never passes them to the template, so no node may declare them.
 */
export const CUSTOM_NODE_RESERVED_FIELDS = ['inline', 'export', 'exportAs'] as const

function definitionSchema(authored: boolean) {
  // The raw checks run in the preprocess step, before the record parse drops
  // what they look for; kept there, the editor's JSON Schema still describes
  // the tabs.
  const prepareConfigSchema = (raw: unknown, ctx: z.RefinementCtx): unknown => {
    unsafeConfigKeyIssues(raw, ctx)
    if (authored) unknownConfigKeyIssues(raw, ctx)
    return normalizeConfigSchema(raw)
  }
  return z
    .object({
      id: z.string().regex(/^[a-z][a-z0-9_-]*$/),
      name: z.string().min(1),
      version: z.string(),
      description: z.string().max(120),
      category: categorySchema,
      tags: z.array(z.string()).optional(),
      icon: z.string().optional(),
      docsUrl: z.string().url().optional(),
      author: z.string().min(1),
      license: z.string().min(1),
      configSchema: z.preprocess(
        prepareConfigSchema,
        z.record(z.string(), configTabSchema).superRefine((tabs, ctx) => {
          for (const [tabId, tab] of Object.entries(tabs)) {
            for (const reserved of CUSTOM_NODE_RESERVED_FIELDS) {
              if (Object.hasOwn(tab.fields, reserved)) {
                ctx.addIssue({
                  code: 'custom',
                  path: [tabId, 'fields', reserved],
                  message: `"${reserved}" is reserved for how the node runs; rename the field`,
                })
              }
            }
          }
          configSchemaIssues(tabs, ctx)
        }),
      ),
      outputSchema: z.record(z.string(), outputFieldSchema),
      providers: z.array(providerSchema).min(1),
      dependencies: z
        .record(
          z
            .string()
            .min(1)
            .max(214)
            .regex(
              /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/,
              'Invalid npm package name',
            ),
          z
            .string()
            .min(1)
            .max(100)
            .regex(
              /^(\*|latest|next|canary|[\^~]?\d+(\.\d+){0,2}(-[a-zA-Z0-9.]+)?(\s*\|\|\s*[\^~]?\d+(\.\d+){0,2}(-[a-zA-Z0-9.]+)?)*)$/,
              'Invalid version range (e.g. ^1.0.0, ~2.3, latest)',
            ),
        )
        .optional(),
      runtime: runtimeHintsSchema.optional(),
      deprecated: z.boolean().optional(),
      deprecationMessage: z.string().optional(),
      replacedBy: z.string().optional(),
    })
    .strict()
}

/**
 * A node definition as a read takes it: from the registry, a stored bundle or
 * an installed node. Unknown keys inside a tab or field are dropped.
 */
export const nodeDefinitionSchema = definitionSchema(false)

/**
 * A node definition as its author writes it (the registry check, the node
 * CLI, a Library publish): the same rules, and a key inside a tab or field
 * the schema does not know is refused.
 */
export const authoredNodeDefinitionSchema = definitionSchema(true)

export const nodeBundleSchema = z
  .object({
    definition: nodeDefinitionSchema,
    templates: z.record(providerSchema, z.string().optional()).check(
      z.refine((templates) => Object.values(templates).some((v) => v !== undefined), {
        message: 'At least one provider template is required',
      }),
    ),
    bundledAt: z.string().datetime(),
    checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  })
  .strict()
