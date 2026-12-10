import { z } from 'zod'
import type { DeploymentConfigUiSchema } from '@awaitstep/codegen'
import { DEFAULT_DEPLOY_LOGGING, type DeployLogging } from '@awaitstep/ir'
import { DEFAULT_RETENTION } from './codegen/retention.js'

/**
 * A Cloudflare retention duration: milliseconds as a number, or a duration
 * string like "7 days" (same grammar as WorkflowSleepDuration).
 */
export const cloudflareRetentionDurationSchema = z.union([
  z.number().int().positive(),
  z
    .string()
    .trim()
    .regex(/^\d+\s+(second|minute|hour|day|week|month|year)s?$/i, {
      message: 'Use a duration like "7 days" or milliseconds as a number',
    }),
])

export const cloudflareRouteSchema = z.object({
  pattern: z.string().min(1),
  zoneName: z.string().min(1),
})

/**
 * Schema for one queue-consumer entry. Reused by both:
 * - `cloudflareDeploymentConfigSchema.queueConsumers` (per-deploy overrides)
 * - the inline `@config { ... }` block parser inside a `@queue function`
 *   handler body (which omits `queue` since it's derived from the function name)
 */
export const cloudflareQueueConsumerSchema = z
  .object({
    queue: z.string().min(1),
    maxBatchSize: z.number().int().min(1).max(100).optional(),
    maxBatchTimeout: z.number().int().min(0).max(60).optional(),
    maxRetries: z.number().int().min(0).max(100).optional(),
    deadLetterQueue: z.string().min(1).optional(),
    maxConcurrency: z.number().int().min(1).max(20).optional(),
  })
  .strict()

/** Same as above but without the `queue` field — used for inline `@config` blocks. */
export const cloudflareInlineQueueConfigSchema = cloudflareQueueConsumerSchema
  .omit({ queue: true })
  .strict()

export type CloudflareQueueConsumer = z.infer<typeof cloudflareQueueConsumerSchema>
export type CloudflareInlineQueueConfig = z.infer<typeof cloudflareInlineQueueConfigSchema>

/** One logical binding mapped to a physical resource for a deployment connection. */
export const cloudflareBindingMappingSchema = z
  .object({
    kind: z.string().min(1).optional(),
    resourceId: z.string().min(1).optional(),
    resourceName: z.string().min(1).optional(),
  })
  .strict()

export type CloudflareBindingMapping = z.infer<typeof cloudflareBindingMappingSchema>

/** The wrangler `observability` block, as a deploy writes it. */
export type ObservabilityConfig = {
  enabled?: boolean
  head_sampling_rate?: number
  logs?: {
    enabled?: boolean
    head_sampling_rate?: number
    persist?: boolean
    invocation_logs?: boolean
  }
  traces?: { enabled?: boolean; persist?: boolean; head_sampling_rate?: number }
}

/**
 * The wrangler `observability` block the five switches describe. `enabled` is
 * Cloudflare's shorthand for `logs.enabled`, so it follows the logs switch;
 * sampling stays at 1, which is what AwaitStep deploys either way.
 */
export function observabilityFor(logging: DeployLogging): ObservabilityConfig {
  return {
    enabled: logging.logs,
    head_sampling_rate: 1,
    logs: {
      enabled: logging.logs,
      head_sampling_rate: 1,
      persist: logging.keepLogs,
      invocation_logs: logging.invocationLogs,
    },
    traces: { enabled: logging.traces, persist: logging.keepTraces, head_sampling_rate: 1 },
  }
}

/** Frozen, so a later edit to one deploy's copy can't change every deploy's default. */
function frozen(config: ObservabilityConfig): ObservabilityConfig {
  if (config.logs) Object.freeze(config.logs)
  if (config.traces) Object.freeze(config.traces)
  return Object.freeze(config)
}

/**
 * What a Worker deployed to someone's account records unless its own deploy
 * settings say: logs and traces on, not kept (Cloudflare bills for what it
 * keeps), one event per request.
 */
export const DEFAULT_OBSERVABILITY = frozen(observabilityFor(DEFAULT_DEPLOY_LOGGING))

/**
 * What the deploy settings' "Logs and traces" switch turns on (`true`): the
 * install's default, or the built-in one when that default records nothing,
 * so switching it on always records something.
 */
function observabilityOnFor(logging: DeployLogging): ObservabilityConfig {
  return logging.logs || logging.traces
    ? observabilityFor(logging)
    : observabilityFor(DEFAULT_DEPLOY_LOGGING)
}

/** `false`'s form: everything off. */
const OBSERVABILITY_OFF = { enabled: false, logs: { enabled: false }, traces: { enabled: false } }

/** A JSON value with its keys sorted and unset keys left out, to compare two by their JSON. */
function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson)
  if (!value || typeof value !== 'object') return value
  const object = value as Record<string, unknown>
  return Object.fromEntries(
    Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort()
      .map((key) => [key, canonicalJson(object[key])]),
  )
}

/** Whether a deploy's `observability` is the given default, key order aside. */
export function isObservabilityDefault(value: unknown, logging: DeployLogging): boolean {
  return (
    JSON.stringify(canonicalJson(value)) ===
    JSON.stringify(canonicalJson(observabilityFor(logging)))
  )
}

/**
 * The `observability` setting. The deploy settings show it as a switch:
 *   true  → `on`, the install's logs + traces config
 *   false → everything disabled
 *   object → passed through as-is for advanced overrides
 * Unset stays unset: what it deploys is the provider's default, which self-host
 * lets an instance change (Instance settings → Platform settings), or the
 * built-in one.
 */
function observabilityField(on: ObservabilityConfig) {
  return z
    .preprocess(
      (v) => {
        if (v === true) return structuredClone(on)
        if (v === false) return structuredClone(OBSERVABILITY_OFF)
        return v
      },
      z
        .object({
          enabled: z.boolean().optional(),
          head_sampling_rate: z.number().min(0).max(1).optional(),
          headSamplingRate: z.number().min(0).max(1).optional(),
          logs: z
            .object({
              enabled: z.boolean().optional(),
              head_sampling_rate: z.number().min(0).max(1).optional(),
              persist: z.boolean().optional(),
              invocation_logs: z.boolean().optional(),
            })
            .optional(),
          traces: z
            .object({
              enabled: z.boolean().optional(),
              persist: z.boolean().optional(),
              head_sampling_rate: z.number().min(0).max(1).optional(),
            })
            .optional(),
        })
        .optional(),
    )
    .optional()
}

export const cloudflareDeploymentConfigSchema = z
  .object({
    // Routing
    routes: z.array(cloudflareRouteSchema).optional(),
    customDomains: z.array(z.string().min(1)).optional(),

    // Preview & access
    workersDev: z.boolean().optional(),
    previewUrls: z.boolean().optional(),

    // Compatibility
    compatibilityDate: z.string().optional(),
    compatibilityFlags: z.array(z.string()).optional(),

    // Scheduling: written at deploy from the Trigger node's schedules
    // (`ir.trigger.schedules`), never edited here. Each entry is a cron
    // expression (read in UTC), or one with its timezone and run params.
    cronTriggers: z
      .array(
        z.union([
          z.string().min(1),
          z.object({
            cron: z.string().min(1),
            timezone: z.string().min(1).optional(),
            params: z.unknown().optional(),
          }),
        ]),
      )
      .optional(),

    // Logical binding name -> the physical resource for this connection.
    bindings: z.record(z.string(), cloudflareBindingMappingSchema).optional(),

    // Performance (boolean true → { mode: 'smart' } from UI toggle)
    placement: z
      .preprocess(
        (v) => (v === true ? { mode: 'smart' } : v === false ? undefined : v),
        z.object({ mode: z.enum(['smart', 'off']) }).optional(),
      )
      .optional(),
    limits: z
      .preprocess(
        (v) => (typeof v === 'number' ? { cpuMs: v } : v),
        z.object({ cpuMs: z.number().int().positive().optional() }).optional(),
      )
      .optional(),

    // Observability: see `observabilityField`. `true` is the built-in default here; an install
    // with its own default reads it as that (`cloudflareDeploymentConfigSchemaFor`).
    observability: observabilityField(DEFAULT_OBSERVABILITY),
    logpush: z.boolean().optional(),

    // Per-queue consumer settings — populated automatically from `@queue function NAME(...)`
    // declarations in trigger code. Each entry tunes the consumer for one queue
    // name. Cloudflare defaults apply to fields left undefined.
    queueConsumers: z.array(cloudflareQueueConsumerSchema).optional(),

    // Instance retention — how long Cloudflare keeps instance state (step
    // outputs, status, errors) after a run ends. Stored state bills at
    // $0.20/GB-month past 1 GB, so AwaitStep applies a 7-day default when
    // unset instead of the account maximum (3 days Free / 30 days Paid).
    retention: z
      .object({
        successRetention: cloudflareRetentionDurationSchema.optional(),
        errorRetention: cloudflareRetentionDurationSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()

export type CloudflareRoute = z.infer<typeof cloudflareRouteSchema>
export type CloudflareDeploymentConfig = z.infer<typeof cloudflareDeploymentConfigSchema>

/** The settings schema for an install whose own logging default `true` turns on. */
export function cloudflareDeploymentConfigSchemaFor(
  logging: DeployLogging,
): typeof cloudflareDeploymentConfigSchema {
  return cloudflareDeploymentConfigSchema.extend({
    observability: observabilityField(observabilityOnFor(logging)),
  })
}

/**
 * A workflow's worker serves no URL by default (D-9): its generated `fetch`
 * starts instances and reads their status for anyone who can reach it. Until
 * it has one (a route, custom domain, or workers.dev turned on), AwaitStep
 * starts its runs through the Cloudflare API; then it runs them through that
 * URL, so the workflow's own handler runs. Preview URLs are served on
 * workers.dev too. A function keeps both: it is called at its own URL.
 */
export const WORKFLOW_DEFAULT_ACCESS = { workersDev: false, previewUrls: false } as const

export const cloudflareDefaultDeploymentConfig: CloudflareDeploymentConfig = {
  workersDev: true,
  previewUrls: true,
  retention: { ...DEFAULT_RETENTION },
  // The built-in logging a deployed Worker gets, and what `WRANGLER_BASE_CONFIG` deploys when it is
  // unset. A self-hosted install can change it for its own deploys (Instance settings → Platform settings).
  observability: structuredClone(DEFAULT_OBSERVABILITY),
}

export const cloudflareDeploymentConfigUiSchema: DeploymentConfigUiSchema = {
  groups: [
    {
      title: 'Routing',
      fields: [
        {
          path: 'routes',
          label: 'Route patterns',
          widget: 'array-of-objects',
          help: 'Needs a Cloudflare zone. Public; calls here aren’t recorded',
          summaryLabel: 'Routes',
        },
        {
          path: 'customDomains',
          label: 'Custom domains',
          widget: 'array',
          placeholder: 'api.example.com',
          help: 'DNS and SSL handled for you. Public; calls here aren’t recorded',
          summaryLabel: 'Domains',
        },
      ],
    },
    {
      title: 'Preview & access',
      fields: [
        {
          path: 'workersDev',
          label: 'workers.dev subdomain',
          widget: 'boolean',
          help: 'Public at <name>.workers.dev; calls there aren’t recorded',
          summaryLabel: 'workers.dev',
        },
        {
          path: 'previewUrls',
          label: 'Preview URLs',
          widget: 'boolean',
          help: 'A unique URL per deployment',
          summaryLabel: 'Preview URLs',
        },
      ],
    },
    {
      title: 'Compatibility',
      fields: [
        {
          path: 'compatibilityDate',
          label: 'Compatibility date',
          widget: 'text',
          placeholder: 'YYYY-MM-DD',
          help: 'The runtime behaviour to pin to. Empty uses the deploy date',
          summaryLabel: 'Date',
        },
        {
          path: 'compatibilityFlags',
          label: 'Flags',
          widget: 'array',
          placeholder: 'nodejs_compat',
          help: 'Opt into runtime features',
          summaryLabel: 'Flags',
        },
      ],
    },
    {
      title: 'Performance',
      fields: [
        {
          path: 'placement',
          label: 'Smart Placement',
          widget: 'boolean',
          help: 'Run closer to your backend services',
          summaryLabel: 'Smart Placement',
        },
        {
          // The saved form is `{ cpuMs }`; the bare number the schema also takes reads back as that.
          path: 'limits.cpuMs',
          label: 'CPU limit (ms)',
          widget: 'number',
          help: 'Per invocation',
          summaryLabel: 'CPU ms',
        },
      ],
    },
    {
      title: 'Instance retention',
      description:
        'Stored state is billed past 1 GB, so AwaitStep caps this rather than using the account maximum.',
      fields: [
        {
          path: 'retention.successRetention',
          label: 'Successful runs',
          widget: 'text',
          placeholder: '7 days',
          help: 'How long step state is kept',
          summaryLabel: 'Success',
        },
        {
          path: 'retention.errorRetention',
          label: 'Failed runs',
          widget: 'text',
          placeholder: '7 days',
          help: 'Errored and terminated runs',
          summaryLabel: 'Failure',
        },
      ],
    },
    {
      title: 'Observability',
      fields: [
        {
          path: 'observability',
          label: 'Logs and traces',
          widget: 'boolean',
          help: 'Record what each invocation does',
          summaryLabel: 'Observability',
          // Mirrors the schema preprocess for `true` so sub-fields below display
          // the canonical defaults until the user overrides them, and so a
          // sub-field edit can materialize the parent without losing context.
          defaultObject: DEFAULT_OBSERVABILITY,
          // `false` is stored in this form; it reads back as off.
          offObject: OBSERVABILITY_OFF,
        },
        {
          path: 'observability.logs.enabled',
          label: 'Logs',
          widget: 'boolean',
          help: 'Console output and uncaught errors',
          summaryLabel: 'Logs',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'observability.logs.persist',
          label: 'Keep logs',
          widget: 'boolean',
          help: 'Searchable in the Cloudflare dashboard for 7 days. Cloudflare charges for what it keeps',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'observability.logs.invocation_logs',
          label: 'Invocation events',
          widget: 'boolean',
          help: 'One event per request',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'observability.traces.enabled',
          label: 'Traces',
          widget: 'boolean',
          help: 'What each invocation did, span by span',
          summaryLabel: 'Traces',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'observability.traces.persist',
          label: 'Keep traces',
          widget: 'boolean',
          help: 'Searchable in the Cloudflare dashboard. Cloudflare charges for what it keeps',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'observability.head_sampling_rate',
          label: 'Sampling',
          widget: 'number',
          placeholder: '1',
          help: 'Share of invocations recorded, 0–1',
          summaryLabel: 'Sampling',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'observability.logs.head_sampling_rate',
          label: 'Logs sampling',
          widget: 'number',
          placeholder: '1',
          help: 'Overrides Sampling for logs',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'observability.traces.head_sampling_rate',
          label: 'Traces sampling',
          widget: 'number',
          placeholder: '1',
          help: 'Overrides Sampling for traces',
          visibleWhen: { path: 'observability', truthy: true },
        },
        {
          path: 'logpush',
          label: 'Logpush',
          widget: 'boolean',
          help: 'Forward logs to a Logpush destination',
          advanced: true,
        },
      ],
    },
  ],
}

/**
 * The settings form for an install with its own logging default: the "Logs and
 * traces" switch shows, and turns on, what `true` deploys there.
 */
export function cloudflareDeploymentConfigUiSchemaFor(
  logging: DeployLogging,
): DeploymentConfigUiSchema {
  const on = observabilityOnFor(logging)
  return {
    ...cloudflareDeploymentConfigUiSchema,
    groups: cloudflareDeploymentConfigUiSchema.groups.map((group) => ({
      ...group,
      fields: group.fields.map((field) =>
        field.path === 'observability' ? { ...field, defaultObject: on } : field,
      ),
    })),
  }
}
