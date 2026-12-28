import { producerQueueName, type BindingRequirement } from './codegen/bindings.js'
import type { SubWorkflowBinding } from './codegen/generators/sub-workflow.js'
import type { SubScriptBinding } from './codegen/generators/sub-script.js'
import {
  RUN_TRACKER_BINDING,
  RUN_TRACKER_CLASS,
  RUN_TRACKER_MIGRATION_TAG,
} from './codegen/run-tracker.js'
import { DEFAULT_OBSERVABILITY, type ObservabilityConfig } from './config-schema.js'

/**
 * The newest compatibility date the local runtime of the pinned wrangler
 * (`PINNED_WRANGLER_VERSION`, its `workerd`) runs. It refuses to start a
 * Worker asking for a later one, so a local run (local dev, a test session)
 * asks for no later date. A test keeps it equal to the installed runtime's.
 */
export const LOCAL_RUNTIME_COMPATIBILITY_DATE = '2026-11-19'

/**
 * The compatibility date a workflow gets when its settings name none: the
 * day it is built (UTC), so it runs on the runtime as it is that day. A local
 * run takes the local runtime's newest date when that is earlier.
 */
export function defaultCompatibilityDate(options: { localDev?: boolean; now?: Date } = {}): string {
  const today = (options.now ?? new Date()).toISOString().slice(0, 10)
  return options.localDev && today > LOCAL_RUNTIME_COMPATIBILITY_DATE
    ? LOCAL_RUNTIME_COMPATIBILITY_DATE
    : today
}

export const WRANGLER_BASE_CONFIG = {
  compatibility_flags: ['nodejs_compat'],
  // What a Worker records when its deploy settings say nothing: logs and traces
  // on, not kept (Cloudflare bills for what it keeps), one event per request.
  observability: DEFAULT_OBSERVABILITY,
} as const

export interface WranglerWorkflowConfig {
  /**
   * Discriminator for the deploy artifact. `'workflow'` (default) emits a
   * primary `workflows[0]` entry binding the deployed `WorkflowEntrypoint`
   * class to `env.WORKFLOW`. `'script'` omits that primary entry — scripts
   * are fetch-only Workers and have no Workflow class to bind.
   */
  kind?: 'workflow' | 'script'
  workerName: string
  /** Required when `kind === 'workflow'`; unused for scripts. */
  className?: string
  /** Required when `kind === 'workflow'`; unused for scripts. */
  workflowName?: string
  main: string
  vars?: Record<string, string>
  bindings?: BindingRequirement[]
  subWorkflowBindings?: SubWorkflowBinding[]
  /**
   * Service bindings for `sub_script` calls — emitted as
   * `services: [{ binding, service }]` entries in wrangler.json. Coexists with
   * any service bindings auto-detected from `env.SERVICE_*` references; the
   * two sources are merged with sub-script entries taking precedence on
   * binding-name conflicts.
   */
  subScriptBindings?: SubScriptBinding[]
  previewUrls?: boolean
  workersDev?: boolean
  routes?: Array<{ pattern: string; zone_name: string }>
  customDomains?: string[]
  compatibilityDate?: string
  compatibilityFlags?: string[]
  cronTriggers?: string[]
  placement?: { mode: string }
  limits?: { cpuMs?: number }
  observability?: ObservabilityConfig
  logpush?: boolean
  /** Static provider-profile `wrangler` overrides. Generated fields are protected. */
  overrides?: Record<string, unknown>
  /**
   * Per-queue consumer settings — populated by the adapter from `@queue function NAME`
   * annotations cross-referenced with the deployment config's `queueConsumers`.
   * Each entry produces one `queues.consumers[]` row in the emitted wrangler config.
   * Cloudflare defaults apply to fields left undefined.
   */
  queueConsumers?: Array<{
    queue: string
    maxBatchSize?: number
    maxBatchTimeout?: number
    maxRetries?: number
    deadLetterQueue?: string
    maxConcurrency?: number
  }>
  localDev?: boolean
  /**
   * Read with `localDev` only: the connection string each Hyperdrive binding connects to directly, by its
   * name. `wrangler dev` refuses to start for a binding without one.
   */
  localDatabases?: Record<string, string>
  /**
   * The Worker carries the run tracker (the bundle's `runTracker`): its Durable Object class is bound, and
   * created by a migration whose tag never changes, so a second deploy changes nothing. Generator-owned.
   */
  runTracker?: boolean
}

export function generateWranglerConfig(config: WranglerWorkflowConfig): string {
  const isScript = config.kind === 'script'

  if (!isScript && (!config.className || !config.workflowName)) {
    throw new Error('generateWranglerConfig: workflow deploys require className and workflowName')
  }

  // A binding with no class is a target no deploy resolved (a test session, local dev): Cloudflare
  // can't bind it, so it is left out and a call to it fails as not bound.
  const subWorkflowEntries = (config.subWorkflowBindings ?? []).flatMap((b) =>
    b.className
      ? [{ binding: b.binding, name: b.name, class_name: b.className, script_name: b.scriptName }]
      : [],
  )

  const workflowsEntries = isScript
    ? subWorkflowEntries
    : [
        {
          binding: 'WORKFLOW',
          name: config.workflowName!,
          class_name: config.className!,
        },
        ...subWorkflowEntries,
      ]

  const wranglerConfig: Record<string, unknown> = {
    compatibility_date:
      config.compatibilityDate ?? defaultCompatibilityDate({ localDev: config.localDev }),
    compatibility_flags: config.compatibilityFlags ?? WRANGLER_BASE_CONFIG.compatibility_flags,
    observability: config.observability ?? WRANGLER_BASE_CONFIG.observability,
    name: config.workerName,
    main: config.main,
  }
  if (workflowsEntries.length > 0) {
    wranglerConfig.workflows = workflowsEntries
  }
  if (config.runTracker && !isScript) {
    wranglerConfig.durable_objects = {
      bindings: [{ name: RUN_TRACKER_BINDING, class_name: RUN_TRACKER_CLASS }],
    }
    wranglerConfig.migrations = [
      { tag: RUN_TRACKER_MIGRATION_TAG, new_sqlite_classes: [RUN_TRACKER_CLASS] },
    ]
  }
  if (config.previewUrls !== undefined) {
    wranglerConfig.preview_urls = config.previewUrls
  }
  if (config.workersDev !== undefined) {
    wranglerConfig.workers_dev = config.workersDev
  }
  if (config.vars && Object.keys(config.vars).length > 0) {
    wranglerConfig.vars = config.vars
  }
  if (config.routes && config.routes.length > 0) {
    const allRoutes: Array<Record<string, unknown>> = config.routes.map((r) => ({
      pattern: r.pattern,
      zone_name: r.zone_name,
    }))
    if (config.customDomains && config.customDomains.length > 0) {
      for (const domain of config.customDomains) {
        allRoutes.push({ pattern: domain, custom_domain: true })
      }
    }
    wranglerConfig.routes = allRoutes
  } else if (config.customDomains && config.customDomains.length > 0) {
    wranglerConfig.routes = config.customDomains.map((domain) => ({
      pattern: domain,
      custom_domain: true,
    }))
  }
  // Always written, empty included: with no `crons` key wrangler leaves the Worker's schedules as they
  // are, so one removed here went on firing after the redeploy. An empty list is what removes them.
  wranglerConfig.triggers = { crons: config.cronTriggers ?? [] }
  if (config.placement && config.placement.mode !== 'off') {
    wranglerConfig.placement = { mode: config.placement.mode }
  }
  if (config.limits?.cpuMs && config.limits.cpuMs > 10) {
    wranglerConfig.limits = { cpu_ms: config.limits.cpuMs }
  }
  if (config.logpush) {
    wranglerConfig.logpush = true
  }

  if (config.bindings && config.bindings.length > 0) {
    const kvBindings: unknown[] = []
    const d1Bindings: unknown[] = []
    const r2Bindings: unknown[] = []
    const queueProducers: unknown[] = []
    const serviceBindings: unknown[] = []
    const vectorizeBindings: unknown[] = []
    const analyticsEngineBindings: unknown[] = []
    const hyperdriveBindings: unknown[] = []
    let aiBinding: unknown | null = null
    let browserBinding: unknown | null = null

    for (const b of config.bindings) {
      switch (b.type) {
        case 'kv':
          if (config.localDev) {
            kvBindings.push({ binding: b.name, id: `local-${b.name.toLowerCase()}` })
          } else {
            kvBindings.push({ binding: b.name, id: b.resourceId! })
          }
          break
        case 'd1':
          if (config.localDev) {
            d1Bindings.push({
              binding: b.name,
              database_id: `local-${b.name.toLowerCase()}`,
              database_name: b.name,
            })
          } else {
            d1Bindings.push({
              binding: b.name,
              database_id: b.resourceId!,
              database_name: b.name,
            })
          }
          break
        case 'r2':
          r2Bindings.push({ binding: b.name, bucket_name: b.resourceId ?? b.name.toLowerCase() })
          break
        case 'queue':
          // CF queue names must be lowercase alphanumeric + hyphens only
          // (no underscores). We derive the JS-identifier form first
          // (`QUEUE_FOO_BAR` → `foo_bar`) then normalize to CF naming
          // (`foo_bar` → `foo-bar`). Same conversion applied to consumer
          // function names so producer and consumer agree.
          // The `<NAME>_BINDING_ID` env var override is taken verbatim
          // (the user is responsible for using a CF-valid name).
          queueProducers.push({ binding: b.name, queue: producerQueueName(b) })
          break
        case 'service':
          serviceBindings.push({ binding: b.name, service: b.resourceId ?? b.name.toLowerCase() })
          break
        case 'ai':
          aiBinding = { binding: b.name }
          break
        case 'vectorize':
          vectorizeBindings.push({
            binding: b.name,
            index_name: b.resourceId ?? b.name.toLowerCase(),
          })
          break
        case 'analytics_engine':
          analyticsEngineBindings.push({ binding: b.name })
          break
        case 'hyperdrive':
          if (config.localDev) {
            hyperdriveBindings.push({
              binding: b.name,
              id: `local-${b.name.toLowerCase()}`,
              ...(config.localDatabases?.[b.name] !== undefined && {
                localConnectionString: config.localDatabases[b.name],
              }),
            })
          } else {
            hyperdriveBindings.push({
              binding: b.name,
              id: b.resourceId!,
            })
          }
          break
        case 'browser':
          browserBinding = { binding: b.name }
          break
      }
    }

    if (kvBindings.length > 0) wranglerConfig.kv_namespaces = kvBindings
    if (d1Bindings.length > 0) wranglerConfig.d1_databases = d1Bindings
    if (r2Bindings.length > 0) wranglerConfig.r2_buckets = r2Bindings
    if (queueProducers.length > 0) {
      const existing = (wranglerConfig.queues ?? {}) as Record<string, unknown>
      wranglerConfig.queues = { ...existing, producers: queueProducers }
    }
    if (serviceBindings.length > 0) wranglerConfig.services = serviceBindings
    if (aiBinding) wranglerConfig.ai = aiBinding
    if (vectorizeBindings.length > 0) wranglerConfig.vectorize = vectorizeBindings
    if (analyticsEngineBindings.length > 0)
      wranglerConfig.analytics_engine_datasets = analyticsEngineBindings
    if (hyperdriveBindings.length > 0) wranglerConfig.hyperdrive = hyperdriveBindings
    if (browserBinding) wranglerConfig.browser = browserBinding
  }

  if (config.queueConsumers && config.queueConsumers.length > 0) {
    const consumers = config.queueConsumers.map((c) => {
      const out: Record<string, unknown> = { queue: c.queue }
      if (c.maxBatchSize !== undefined) out.max_batch_size = c.maxBatchSize
      if (c.maxBatchTimeout !== undefined) out.max_batch_timeout = c.maxBatchTimeout
      if (c.maxRetries !== undefined) out.max_retries = c.maxRetries
      if (c.deadLetterQueue !== undefined) out.dead_letter_queue = c.deadLetterQueue
      if (c.maxConcurrency !== undefined) out.max_concurrency = c.maxConcurrency
      return out
    })
    const existing = (wranglerConfig.queues ?? {}) as Record<string, unknown>
    wranglerConfig.queues = { ...existing, consumers }
  }

  // Merge sub_script service bindings into the services array. Runs outside
  // the `config.bindings` conditional so a workflow with only sub_script
  // calls (and no other auto-detected bindings) still gets a services entry.
  // Code-scan-detected service bindings (env.SERVICE_*) and sub_script
  // bindings can both contribute; on binding-name conflict, sub_script wins
  // because it carries the explicit deployed service name.
  if (config.subScriptBindings && config.subScriptBindings.length > 0) {
    const subScriptEntries = config.subScriptBindings.map((b) => ({
      binding: b.binding,
      service: b.service,
    }))
    const subScriptNames = new Set(subScriptEntries.map((e) => e.binding))
    const existing = (wranglerConfig.services ?? []) as Array<{ binding: string }>
    const filtered = existing.filter((s) => !subScriptNames.has(s.binding))
    wranglerConfig.services = [...filtered, ...subScriptEntries]
  }

  if (config.overrides) {
    // Only provider-neutral, generator-safe fields are accepted. Everything
    // else is generator-owned (bindings, vars, routes, triggers, access flags
    // such as workers_dev/preview_urls) or a host path (`assets`); applying it
    // here would let workflow source silently re-expose or detach the Worker.
    const allowedKeys = new Set([
      'compatibility_date',
      'compatibility_flags',
      'placement',
      'limits',
    ])
    for (const [key, value] of Object.entries(config.overrides)) {
      if (!allowedKeys.has(key)) continue
      if (key === 'compatibility_flags') {
        const generated = (wranglerConfig.compatibility_flags ?? []) as string[]
        const extra = Array.isArray(value)
          ? value.filter((v): v is string => typeof v === 'string')
          : []
        wranglerConfig.compatibility_flags = [...new Set([...generated, ...extra])]
        continue
      }
      wranglerConfig[key] = value
    }
  }

  return JSON.stringify(wranglerConfig, null, 2)
}
