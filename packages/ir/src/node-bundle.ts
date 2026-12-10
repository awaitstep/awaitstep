import { z } from 'zod'
import type { NodeDefinition, Provider } from './node-definition.js'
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

const fieldValidationSchema = z
  .object({
    min: z.number().optional(),
    max: z.number().optional(),
    minLength: z.number().optional(),
    maxLength: z.number().optional(),
    pattern: z.string().optional(),
    format: z.enum(['email', 'url', 'uuid', 'date', 'date-time', 'duration']).optional(),
  })
  .strict()

const configFieldSchema = z
  .object({
    type: fieldTypeSchema,
    label: z.string(),
    description: z.string().optional(),
    required: z.boolean().optional(),
    default: z.unknown().optional(),
    placeholder: z.string().optional(),
    language: z.enum(['sql']).optional(),
    options: z.array(z.string()).optional(),
    control: z.string().max(64).optional(),
    envVarName: z.string().optional(),
    validation: fieldValidationSchema.optional(),
  })
  .strict()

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
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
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

/** The exact bytes a registry bundle checksum is computed over (the index's `stableChecksum`). */
export function nodeBundleChecksumInput(
  definition: NodeDefinition,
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

export const nodeDefinitionSchema = z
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
    configSchema: z.record(z.string(), configFieldSchema).superRefine((fields, ctx) => {
      for (const reserved of CUSTOM_NODE_RESERVED_FIELDS) {
        if (Object.hasOwn(fields, reserved)) {
          ctx.addIssue({
            code: 'custom',
            path: [reserved],
            message: `"${reserved}" is reserved for how the node runs; rename the field`,
          })
        }
      }
    }),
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
