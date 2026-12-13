import { describe, it, expect } from 'vitest'
import { DEFAULT_DEPLOY_LOGGING } from '@awaitstep/ir'
import {
  cloudflareDefaultDeploymentConfig,
  cloudflareDeploymentConfigSchema,
  cloudflareDeploymentConfigUiSchema,
  cloudflareRouteSchema,
} from '../config-schema.js'
import { WRANGLER_BASE_CONFIG } from '../wrangler-config.js'
import { CloudflareWorkflowsAdapter } from '../adapter.js'

describe('cloudflareDeploymentConfigSchema', () => {
  it('accepts an empty config', () => {
    expect(cloudflareDeploymentConfigSchema.safeParse({}).success).toBe(true)
  })

  it('accepts routes and toggles', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      routes: [{ pattern: 'example.com/*', zoneName: 'example.com' }],
      workersDev: true,
      previewUrls: false,
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects triggerCode (workflow-level field, not a deployment setting)', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      triggerCode: 'export default {}',
    })
    expect(parsed.success).toBe(false)
  })

  it('rejects routes missing zoneName', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      routes: [{ pattern: 'example.com/*' }],
    })
    expect(parsed.success).toBe(false)
  })

  it('rejects empty route patterns', () => {
    const parsed = cloudflareRouteSchema.safeParse({ pattern: '', zoneName: 'example.com' })
    expect(parsed.success).toBe(false)
  })

  it('accepts connection-scoped binding mappings', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      bindings: {
        KV_USERS: { kind: 'kv', resourceId: 'namespace-123' },
        BUCKET_ASSETS: { kind: 'r2', resourceName: 'assets' },
      },
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects unknown fields inside a binding mapping', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      bindings: { KV_USERS: { kind: 'kv', resourceId: 'abc', secret: 'no' } },
    })
    expect(parsed.success).toBe(false)
  })

  it('rejects unknown top-level keys', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({ unknownField: true })
    expect(parsed.success).toBe(false)
  })
})

describe('cloudflareDeploymentConfigSchema — retention', () => {
  it('accepts duration strings and millisecond numbers', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      retention: { successRetention: '7 days', errorRetention: 86400000 },
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts a partial retention object', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      retention: { errorRetention: '30 days' },
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects malformed duration strings', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      retention: { successRetention: 'seven days-ish' },
    })
    expect(parsed.success).toBe(false)
  })

  it('rejects unknown retention fields', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      retention: { keepForever: true },
    })
    expect(parsed.success).toBe(false)
  })

  it('defaults to 7-day retention in the default deployment config', () => {
    expect(cloudflareDefaultDeploymentConfig.retention).toEqual({
      successRetention: '7 days',
      errorRetention: '7 days',
    })
  })
})

describe('cloudflareDeploymentConfigSchema — queueConsumers', () => {
  it('accepts a valid queueConsumers array', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      queueConsumers: [
        {
          queue: 'emails',
          maxBatchSize: 25,
          maxBatchTimeout: 30,
          maxRetries: 3,
          deadLetterQueue: 'emails-dlq',
          maxConcurrency: 5,
        },
      ],
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts an entry with only the queue name (defaults applied at wrangler emission)', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      queueConsumers: [{ queue: 'jobs' }],
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects empty queue name', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      queueConsumers: [{ queue: '' }],
    })
    expect(parsed.success).toBe(false)
  })

  it.each([
    ['maxBatchSize above 100', { maxBatchSize: 101 }],
    ['maxBatchSize below 1', { maxBatchSize: 0 }],
    ['maxConcurrency above 20 (CF cap)', { maxConcurrency: 21 }],
  ])('rejects %s', (_label, fields) => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      queueConsumers: [{ queue: 'jobs', ...fields }],
    })
    expect(parsed.success).toBe(false)
  })

  it('rejects unknown keys inside a queue consumer entry', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      queueConsumers: [{ queue: 'jobs', unknownField: true }],
    })
    expect(parsed.success).toBe(false)
  })
})

describe('cloudflareDefaultDeploymentConfig', () => {
  it('validates against its own schema', () => {
    expect(
      cloudflareDeploymentConfigSchema.safeParse(cloudflareDefaultDeploymentConfig).success,
    ).toBe(true)
  })
})

describe('getDefaultDeploymentConfig', () => {
  const adapter = new CloudflareWorkflowsAdapter()

  it('starts a workflow with no public URL: the API runs it (D-9)', () => {
    const defaults = adapter.getDefaultDeploymentConfig('workflow')
    expect(defaults.workersDev).toBe(false)
    expect(defaults.previewUrls).toBe(false)
    expect(cloudflareDeploymentConfigSchema.safeParse(defaults).success).toBe(true)
    // A workflow is the kind when none is named.
    expect(adapter.getDefaultDeploymentConfig()).toEqual(defaults)
  })

  it('keeps a function at its workers.dev URL, where it is called', () => {
    const defaults = adapter.getDefaultDeploymentConfig('script')
    expect(defaults.workersDev).toBe(true)
    expect(defaults.previewUrls).toBe(true)
  })

  it('defaults observability to exactly what an unset config deploys', () => {
    // Shown as on (logs and traces), not kept, one event per request: what WRANGLER_BASE_CONFIG sends.
    expect(cloudflareDefaultDeploymentConfig.observability).toEqual(
      WRANGLER_BASE_CONFIG.observability,
    )
    expect(cloudflareDefaultDeploymentConfig.observability?.logs?.persist).toBe(false)
    expect(cloudflareDefaultDeploymentConfig.observability?.traces?.persist).toBe(false)
    expect(cloudflareDefaultDeploymentConfig.observability?.logs?.invocation_logs).toBe(true)
  })

  it('uses what the install says a deployed Worker records, when it says', () => {
    const kept = new CloudflareWorkflowsAdapter({
      deployLogging: {
        logs: true,
        traces: false,
        keepLogs: true,
        keepTraces: false,
        invocationLogs: false,
      },
    })
    const observability = kept.getDefaultDeploymentConfig('workflow').observability
    expect(observability?.enabled).toBe(true)
    expect(observability?.logs).toEqual({
      enabled: true,
      head_sampling_rate: 1,
      persist: true,
      invocation_logs: false,
    })
    expect(observability?.traces).toEqual({
      enabled: false,
      persist: false,
      head_sampling_rate: 1,
    })
  })

  it('shows the install’s default in the preview when the settings say nothing', () => {
    const adapter = new CloudflareWorkflowsAdapter({
      deployLogging: { ...DEFAULT_DEPLOY_LOGGING, keepLogs: true },
    })
    const preview = adapter.buildDeploymentConfigPreview({})
    expect(preview.content.observability).toMatchObject({ logs: { persist: true } })
  })

  it('shows a workflow’s own logging in the preview, over the default', () => {
    const adapter = new CloudflareWorkflowsAdapter({
      deployLogging: { ...DEFAULT_DEPLOY_LOGGING, keepLogs: true },
    })
    const preview = adapter.buildDeploymentConfigPreview({
      observability: { logs: { enabled: true, persist: false } },
    })
    // What the deploy writes: the workflow's block as it is, nothing of the default's merged in.
    expect(preview.content.observability).toEqual({ logs: { enabled: true, persist: false } })
  })

  it('turns the logging switch on as the install’s default, in the schema and the form', () => {
    const logging = { ...DEFAULT_DEPLOY_LOGGING, keepLogs: true, invocationLogs: false }
    const adapter = new CloudflareWorkflowsAdapter({ deployLogging: logging })
    const parsed = adapter.deploymentConfigSchema.safeParse({ observability: true })
    expect(parsed.success && parsed.data.observability).toEqual(
      adapter.getDefaultDeploymentConfig('workflow').observability,
    )
    const toggle = adapter.deploymentConfigUiSchema.groups
      .flatMap((group) => group.fields)
      .find((field) => field.path === 'observability')
    expect(toggle?.defaultObject).toEqual(parsed.success && parsed.data.observability)
  })

  it('turns the logging switch on as the built-in default when the install’s records nothing', () => {
    const adapter = new CloudflareWorkflowsAdapter({
      deployLogging: { ...DEFAULT_DEPLOY_LOGGING, logs: false, traces: false },
    })
    const parsed = adapter.deploymentConfigSchema.safeParse({ observability: true })
    expect(parsed.success && parsed.data.observability).toEqual(WRANGLER_BASE_CONFIG.observability)
  })
})

describe('cloudflareDeploymentConfigSchema — observability toggle', () => {
  it('maps boolean true to the built-in logs+traces config', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({ observability: true })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    const obs = parsed.data.observability
    expect(obs?.logs?.enabled).toBe(true)
    expect(obs?.logs?.persist).toBe(false)
    expect(obs?.logs?.invocation_logs).toBe(true)
    expect(obs?.traces?.enabled).toBe(true)
    expect(obs?.traces?.persist).toBe(false)
    // `enabled` is Cloudflare's shorthand for `logs.enabled`, so it agrees with it.
    expect(obs?.enabled).toBe(true)
  })

  it('maps boolean false to a fully-disabled config', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({ observability: false })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    const obs = parsed.data.observability
    expect(obs?.logs?.enabled).toBe(false)
    expect(obs?.traces?.enabled).toBe(false)
  })

  it('passes through an object config as-is', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({
      observability: { logs: { enabled: true, persist: false } },
    })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.observability?.logs?.persist).toBe(false)
  })

  it('leaves an unset observability unset, so the install’s default applies', () => {
    const parsed = cloudflareDeploymentConfigSchema.safeParse({})
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.observability).toBeUndefined()
  })

  it('names the stored form of off, so the switch reads it back as off', () => {
    const off = cloudflareDeploymentConfigSchema.parse({ observability: false }).observability
    const field = cloudflareDeploymentConfigUiSchema.groups
      .flatMap((g) => g.fields)
      .find((f) => f.path === 'observability')
    expect(field?.offObject).toEqual(off)
  })
})

describe('cloudflareDeploymentConfigUiSchema', () => {
  it('only references fields defined in the schema', () => {
    const schemaKeys = new Set(Object.keys(cloudflareDeploymentConfigSchema.shape))
    for (const group of cloudflareDeploymentConfigUiSchema.groups) {
      for (const field of group.fields) {
        const topKey = field.path.split('.')[0]
        expect(schemaKeys.has(topKey)).toBe(true)
      }
    }
  })

  it('reads the CPU limit from the saved form, not the number the toggle-era form sent', () => {
    // A stored config is the parsed one: a bare number becomes `{ cpuMs }`, which a
    // field at `limits` would show as "[object Object]".
    const saved = cloudflareDeploymentConfigSchema.parse({ limits: 300 }) as {
      limits?: { cpuMs?: number }
    }
    const field = cloudflareDeploymentConfigUiSchema.groups
      .flatMap((g) => g.fields)
      .find((f) => f.label === 'CPU limit (ms)')
    expect(field?.path).toBe('limits.cpuMs')
    expect(saved.limits?.cpuMs).toBe(300)
  })
})
