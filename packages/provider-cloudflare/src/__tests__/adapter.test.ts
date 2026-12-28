import { CloudflareApiError } from '../api-error.js'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import type { ScriptIR, WorkflowIR } from '@awaitstep/ir'
import type { ProviderConfig } from '@awaitstep/codegen'
import { RunGoneError } from '@awaitstep/codegen'
import { providerEntrySource } from './codegen/bundle-source.js'
import {
  CloudflareWorkflowsAdapter,
  buildQueueConsumers,
  buildCronTriggers,
  localDevWarnings,
} from '../adapter.js'
import type { WranglerDeployer } from '../deploy/deployer.js'

const mockDeployer: WranglerDeployer = {
  build: vi.fn(),
  deploy: vi.fn().mockResolvedValue({
    success: true,
    workerName: 'awaitstep-test-workflow',
    workerUrl: 'https://awaitstep-test-workflow.workers.dev',
  }),
  deleteWorker: vi.fn().mockResolvedValue({ success: true }),
}

/** The Workflow names run lookups asked Cloudflare for. */
const lookedUp = vi.hoisted(() => ({ names: [] as string[], fail: null as Error | null }))
/** What a takedown asked Cloudflare to delete, in order, and what each delete answers. */
const deleted = vi.hoisted(() => ({
  calls: [] as string[],
  workflow: null as Error | null,
  worker: null as Error | null,
}))

/** The account's queues as a deploy finds them, and the consumers it removed. */
const queues = vi.hoisted(() => ({
  listed: [] as Array<{
    queue_id: string
    queue_name: string
    consumers: Array<{ consumer_id: string; type: string; script: string }>
  }>,
  detached: [] as string[],
  /** How many times the account was asked for its queues. */
  reads: 0,
}))

vi.mock('../api.js', () => ({
  CloudflareAPI: class {
    async createInstance() {
      return { id: 'instance-abc' }
    }
    async getInstanceStatus(workflowName: string) {
      lookedUp.names.push(workflowName)
      if (lookedUp.fail) throw lookedUp.fail
      return { id: 'instance-abc', status: 'complete', output: { result: 42 } }
    }
    async pauseInstance() {
      if (lookedUp.fail) throw lookedUp.fail
    }
    async deleteWorkflow(name: string) {
      deleted.calls.push(`workflow ${name}`)
      if (deleted.workflow) throw deleted.workflow
    }
    async deleteWorker(name: string) {
      deleted.calls.push(`worker ${name}`)
      if (deleted.worker) throw deleted.worker
    }
    async listQueues(page: number) {
      queues.reads += 1
      return page === 1 ? queues.listed : []
    }
    async deleteQueueConsumer(queueId: string, consumerId: string) {
      queues.detached.push(`${queueId}/${consumerId}`)
    }
  },
}))

/** A queue the test Worker consumes. */
const consumed = (id: string, name: string, consumerId: string) => ({
  queue_id: id,
  queue_name: name,
  consumers: [{ consumer_id: consumerId, type: 'worker', script: 'awaitstep-test-workflow' }],
})

const simpleIR: WorkflowIR = {
  metadata: {
    name: 'test-workflow',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'step-1',
      type: 'step',
      name: 'Hello',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return { hello: "world" };' },
    },
  ],
  edges: [],
  entryNodeId: 'step-1',
}

const providerConfig: ProviderConfig = {
  provider: 'cloudflare',
  credentials: { accountId: 'acc123', apiToken: 'tok123' },
  options: { workflowId: 'test-workflow', workflowName: 'test-workflow' },
}

const PROFILE_DB =
  "import { defineCloudflare } from '#awaitstep/cloudflare'\nexport default defineCloudflare({ bindings: { DB: { kind: 'd1' } } })"

describe('CloudflareWorkflowsAdapter', () => {
  const adapter = new CloudflareWorkflowsAdapter({ deployer: mockDeployer })

  it('has the correct name', () => {
    expect(adapter.name).toBe('cloudflare')
  })

  describe('validate', () => {
    it('accepts valid IR', () => {
      const result = adapter.validate(simpleIR)
      expect(result.ok).toBe(true)
    })

    it('reports a kind conflict between a profile file and step usage', () => {
      const ir: WorkflowIR = {
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            data: { code: "import { d1 } from '#awaitstep/cloudflare'; d1(env, 'SHARED')" },
          },
        ],
        runtime: {
          files: [
            {
              path: 'providers/cloudflare.ts',
              source: [
                "import { defineCloudflare } from '#awaitstep/cloudflare'",
                "export default defineCloudflare({ bindings: { SHARED: { kind: 'kv' } } })",
              ].join('\n'),
            },
          ],
        },
      }
      const result = adapter.validate(ir)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.errors.map((e) => e.message)).toContain(
          'Binding "SHARED" is declared as d1 but the provider profile uses kv',
        )
      }
    })

    it.each([
      [
        'a canvas declaration',
        { resources: [{ name: 'WORKFLOW', kind: 'kv', provider: 'cloudflare' }] },
        'WORKFLOW',
      ],
      [
        'a provider profile',
        {
          files: [
            {
              path: 'providers/cloudflare.ts',
              source:
                "import { defineCloudflare } from '#awaitstep/cloudflare'\nexport default defineCloudflare({ bindings: { AWAITSTEP_DB: { kind: 'd1' } } })",
            },
          ],
        },
        'AWAITSTEP_DB',
      ],
      [
        'a lower-case declaration',
        { resources: [{ name: 'awaitstep_db', kind: 'd1', provider: 'cloudflare' }] },
        'awaitstep_db',
      ],
    ])('refuses a reserved binding name in %s', (_where, runtime, name) => {
      const result = adapter.validate({ ...simpleIR, runtime } as WorkflowIR)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.errors.map((e) => e.message).join('\n')).toContain(
          `Binding "${name}" uses a name`,
        )
      }
    })

    it('refuses an accessor call that would bind a reserved name', () => {
      const result = adapter.validate({
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            data: {
              code: "import { kv } from '#awaitstep/cloudflare'; return kv(env, 'AWAITSTEP_RUN_TRACKER')",
            },
          },
        ],
      })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.errors.map((e) => e.message).join('\n')).toContain(
          'Binding "AWAITSTEP_RUN_TRACKER" uses a name',
        )
      }
    })

    it("lets code read AwaitStep's own workflow binding", () => {
      const result = adapter.validate({
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            data: {
              code: "import { workflow } from '#awaitstep/cloudflare'; return workflow(env, 'WORKFLOW')",
            },
          },
        ],
      })
      expect(result.ok).toBe(true)
    })

    it('rejects invalid IR', () => {
      const result = adapter.validate({
        ...simpleIR,
        entryNodeId: 'nonexistent',
      })
      expect(result.ok).toBe(false)
    })
  })

  describe('generate', () => {
    it('generates a TypeScript artifact', () => {
      const bundle = adapter.generate(simpleIR)
      expect(bundle.entry).toBe('worker.ts')
      expect(bundle.primary).toBe('awaitstep/workflow.ts')
      expect(providerEntrySource(bundle)).toContain('WorkflowEntrypoint')
      expect(providerEntrySource(bundle)).toContain('class TestWorkflow')
      const workflow = bundle.files.find((f) => f.path === 'awaitstep/workflow.ts')!
      expect(workflow.source).toContain('flow.step("Hello (step-1)"')
    })

    it('uses default trigger code when no triggerCode provided', () => {
      const bundle = adapter.generate(simpleIR)
      expect(providerEntrySource(bundle)).toContain('const params = await request.json()')
      // Started through the module's startWorkflow, so the request's instance id is used.
      expect(providerEntrySource(bundle)).toContain(
        'return Response.json(await awaitstepStartWorkflow(env, params));',
      )
    })

    it('uses custom triggerCode from config options', () => {
      const customTrigger =
        'const { name } = await request.json();\nconst instance = await env.WORKFLOW.create({ name });\nreturn Response.json({ instanceId: instance.id });'
      const config: ProviderConfig = {
        provider: 'cloudflare',
        credentials: {},
        options: { triggerCode: customTrigger },
      }
      const bundle = adapter.generate(simpleIR, config)
      expect(providerEntrySource(bundle)).toContain('const { name } = await request.json()')
      expect(providerEntrySource(bundle)).toContain('env.WORKFLOW.create({ name })')
      expect(providerEntrySource(bundle)).not.toContain(
        'env.WORKFLOW.create({ params, retention: AWAITSTEP_RETENTION })',
      )
    })

    it('journals the workflow’s runs for a test session only', () => {
      const session: ProviderConfig = {
        provider: 'cloudflare',
        credentials: {},
        options: { testSession: true },
      }
      expect(providerEntrySource(adapter.generate(simpleIR, session))).toContain(
        'awaitstepJournaledRun',
      )
      expect(providerEntrySource(adapter.generate(simpleIR))).not.toContain('awaitstepJournaledRun')
    })
  })

  describe('deploy', () => {
    it('returns success on successful deploy', async () => {
      const artifact = adapter.generate(simpleIR)
      const result = await adapter.deploy(artifact, providerConfig)
      expect(result.success).toBe(true)
      expect(result.deploymentId).toBe('awaitstep-test-workflow')
      expect(result.dashboardUrl).toBe(
        'https://dash.cloudflare.com/acc123/workers/services/view/awaitstep-test-workflow/production',
      )
    })

    // A queue handler removed since the last deploy: wrangler leaves its consumer attached.
    it('detaches the Worker from a queue this deploy no longer names, and says so', async () => {
      queues.detached = []
      queues.listed = [consumed('q1', 'jobs', 'c1')]
      const result = await adapter.deploy(adapter.generate(simpleIR), providerConfig)
      queues.listed = []
      expect(result.success).toBe(true)
      expect(result.warnings).toEqual([
        'Detached this worker from the queue "jobs", which it no longer handles.',
      ])
      expect(result.detachedQueues).toEqual(['jobs'])
      expect(queues.detached).toEqual(['q1/c1'])
    })

    // wrangler has just attached these: detaching one would stop a queue the deploy handles.
    it('leaves the Worker on the queues this deploy names', async () => {
      queues.detached = []
      queues.listed = [consumed('q1', 'jobs', 'c1'), consumed('q2', 'emails', 'c2')]
      const result = await adapter.deploy(adapter.generate(simpleIR), {
        ...providerConfig,
        options: { ...providerConfig.options, triggerCode: '@queue function jobs(b, e, c) {}' },
      })
      queues.listed = []
      expect(result).toMatchObject({ success: true })
      expect(queues.detached).toEqual(['q2/c2'])
    })

    // One that keeps the build for something else to run: its credentials may name no account.
    it('asks the account nothing after a deploy by a deployer that puts nothing on one', async () => {
      const storing = new CloudflareWorkflowsAdapter({
        deployer: { ...mockDeployer, deploysToAccount: false },
      })
      queues.detached = []
      queues.reads = 0
      queues.listed = [consumed('q1', 'jobs', 'c1')]
      const result = await storing.deploy(storing.generate(simpleIR), providerConfig)
      queues.listed = []
      expect(result).toMatchObject({ success: true, deploymentId: 'awaitstep-test-workflow' })
      expect(result.warnings).toBeUndefined()
      expect(result.detachedQueues).toBeUndefined()
      // No Worker of this name is on the account the credentials name.
      expect(result.dashboardUrl).toBeUndefined()
      expect(queues.reads).toBe(0)
      expect(queues.detached).toEqual([])
    })

    it('refuses a picked workflow whose live deploy recorded no class, by its AwaitStep name', async () => {
      const ir: WorkflowIR = {
        ...simpleIR,
        nodes: [
          ...simpleIR.nodes,
          {
            id: 'call',
            type: 'sub_workflow',
            name: 'Call',
            position: { x: 0, y: 100 },
            version: '1.0.0',
            provider: 'cloudflare',
            data: { target: 'awaitstep', workflowId: 'wf-old', waitForCompletion: false },
          },
        ],
        edges: [{ id: 'e', source: 'step-1', target: 'call' }],
      }
      vi.mocked(mockDeployer.deploy).mockClear()
      const result = await adapter.deploy(adapter.generate(ir), {
        ...providerConfig,
        options: {
          ...providerConfig.options,
          ir,
          callTargets: {
            'wf-old': {
              name: 'Old scorer',
              serviceName: 'awaitstep-wf-old',
              deployedName: 'awaitstep-wf-old',
            },
          },
        },
      })
      expect(result).toMatchObject({
        success: false,
        error:
          'Old scorer was deployed before AwaitStep kept its class, so Call Workflow can’t bind it. Deploy it again first.',
      })
      expect(mockDeployer.deploy).not.toHaveBeenCalled()
    })

    it('binds the class the generated entry exports, after a rename too', async () => {
      // The workflow row was renamed; the saved IR still carries the old name.
      const artifact = adapter.generate({
        ...simpleIR,
        metadata: { ...simpleIR.metadata, name: 'Order follow-up' },
      })
      expect(artifact.entryClass).toBe('OrderFollowUp')
      const entry = artifact.files.find((file) => file.path === 'awaitstep/entry.ts')!
      expect(entry.source).toContain('export class OrderFollowUp extends WorkflowEntrypoint')

      vi.mocked(mockDeployer.deploy).mockClear()
      await adapter.deploy(artifact, {
        ...providerConfig,
        options: { ...providerConfig.options, workflowName: 'Order follow-up v2' },
      })
      const [, options] = vi.mocked(mockDeployer.deploy).mock.calls.at(-1)!
      expect(options.className).toBe('OrderFollowUp')
    })

    it('names the Workflow from its id, whatever its display name', async () => {
      const artifact = adapter.generate(simpleIR)
      // Two workflows that share a display name, with different ids, deploy
      // under different Cloudflare workflow names.
      const first = await adapter.deploy(artifact, {
        ...providerConfig,
        options: { workflowId: 'wf-1', workflowName: 'Order Flow' },
      })
      const second = await adapter.deploy(artifact, {
        ...providerConfig,
        options: { workflowId: 'wf-2', workflowName: 'Order Flow' },
      })
      expect(first.deployedName).toBe('awaitstep-wf-1')
      expect(second.deployedName).toBe('awaitstep-wf-2')

      // The same workflow, renamed, deploys under the same name: the display
      // name is not read for naming.
      const renamed = await adapter.deploy(artifact, {
        ...providerConfig,
        options: { workflowId: 'wf-1', workflowName: 'Renamed Flow' },
      })
      expect(renamed.deployedName).toBe('awaitstep-wf-1')

      // The deployer got the id-based name (which its wrangler config names the
      // Workflow), and a lookup with the stored name asks Cloudflare for that
      // same Workflow.
      const [, deployOptions] = vi.mocked(mockDeployer.deploy).mock.calls.at(-1)!
      expect(deployOptions.workflowName).toBe('awaitstep-wf-1')

      lookedUp.names = []
      await adapter.hasInstance('i-1', {
        ...providerConfig,
        options: { workflowName: renamed.deployedName },
      })
      expect(lookedUp.names).toEqual(['awaitstep-wf-1'])
    })

    it('says a run is gone when Cloudflare has no such Workflow or instance, and nothing else', async () => {
      const config = { ...providerConfig, options: { workflowName: 'Lead enrichment' } }
      const pause = () =>
        adapter.controlRun('pause', { workflowName: 'Lead enrichment', instanceId: 'i-1', config })
      lookedUp.fail = new CloudflareApiError('workflows.api.error.workflow.not_found', 404)
      await expect(pause()).rejects.toMatchObject({ name: 'RunGoneError', what: 'workflow' })
      lookedUp.fail = new CloudflareApiError('workflows.api.error.instance.not_found', 404)
      await expect(pause()).rejects.toMatchObject({ what: 'instance' })
      // An instance that is not there is an answer to whether there is one; a missing Workflow is not.
      expect(await adapter.hasInstance('i-1', config)).toBe(false)
      // An outage, a refused token, or a 404 about something else is worth asking again.
      for (const fail of [
        new CloudflareApiError('Internal error', 500),
        new CloudflareApiError('Could not route to /accounts/x', 404),
      ]) {
        lookedUp.fail = fail
        await expect(pause()).rejects.not.toBeInstanceOf(RunGoneError)
      }
      lookedUp.fail = null
    })

    it('returns error when workflowId is missing', async () => {
      const artifact = adapter.generate(simpleIR)
      const badConfig: ProviderConfig = {
        ...providerConfig,
        options: {},
      }
      const result = await adapter.deploy(artifact, badConfig)
      expect(result.success).toBe(false)
      expect(result.error).toContain('workflowId')
    })

    it('throws when credentials are missing', async () => {
      const artifact = adapter.generate(simpleIR)
      const badConfig: ProviderConfig = {
        ...providerConfig,
        credentials: {},
      }
      await expect(adapter.deploy(artifact, badConfig)).rejects.toThrow(
        'accountId and apiToken are required',
      )
    })

    it('passes routes from deployConfig to deployer', async () => {
      const artifact = adapter.generate(simpleIR)
      const configWithRoute: ProviderConfig = {
        ...providerConfig,
        options: {
          ...providerConfig.options,
          deployConfig: {
            route: { pattern: 'example.com/my-workflow/*', zoneName: 'example.com' },
          },
        },
      }
      await adapter.deploy(artifact, configWithRoute)
      const call = vi.mocked(mockDeployer.deploy).mock.lastCall!
      const deployOpts = call[1]
      expect(deployOpts.routes).toEqual([
        { pattern: 'example.com/my-workflow/*', zone_name: 'example.com' },
        { pattern: 'example.com/my-workflow*', zone_name: 'example.com' },
      ])
    })

    it('omits routes when deployConfig has no route', async () => {
      const artifact = adapter.generate(simpleIR)
      await adapter.deploy(artifact, providerConfig)
      const call = vi.mocked(mockDeployer.deploy).mock.lastCall!
      const deployOpts = call[1]
      expect(deployOpts.routes).toBeUndefined()
    })

    it('returns a structured Compile error when transpile fails (does not throw)', async () => {
      const brokenIR: WorkflowIR = {
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            // Missing comma between properties — sucrase will reject this.
            data: { code: 'const obj = { a: 1\n  b: 2 }; return obj;' },
          },
        ],
      }
      const artifact = adapter.generate(brokenIR)
      const result = await adapter.deploy(artifact, providerConfig)
      expect(result.success).toBe(false)
      // The failing file is named — a bundle has more than one.
      expect(result.error).toMatch(/^Compile error in \S+\.ts:/)
    })

    it('applies a connection’s binding map to the generated wrangler config', async () => {
      const bindingIR: WorkflowIR = {
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            data: { code: 'return env.KV_CACHE.get("key")' },
          },
        ],
      }
      const artifact = adapter.generate(bindingIR)
      const configWithMapping: ProviderConfig = {
        ...providerConfig,
        options: {
          ...providerConfig.options,
          ir: bindingIR,
          deploymentConfig: {
            bindings: { KV_CACHE: { kind: 'kv', resourceId: 'namespace-123' } },
          },
        },
      }
      await adapter.deploy(artifact, configWithMapping)
      const call = vi.mocked(mockDeployer.deploy).mock.lastCall!
      expect(call[1].bindings).toContainEqual(
        expect.objectContaining({
          name: 'KV_CACHE',
          type: 'kv',
          source: 'code-scan',
          resourceId: 'namespace-123',
        }),
      )
    })

    it('prefers a connection mapping over the legacy binding-id env var', async () => {
      const bindingIR: WorkflowIR = {
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            data: { code: 'return env.KV_CACHE.get("key")' },
          },
        ],
      }
      const artifact = adapter.generate(bindingIR)
      const config: ProviderConfig = {
        ...providerConfig,
        envVars: { KV_CACHE_BINDING_ID: { value: 'legacy-id', isSecret: false } },
        options: {
          ...providerConfig.options,
          ir: bindingIR,
          deploymentConfig: {
            bindings: { KV_CACHE: { kind: 'kv', resourceId: 'mapped-id' } },
          },
        },
      }
      await adapter.deploy(artifact, config)
      const call = vi.mocked(mockDeployer.deploy).mock.lastCall!
      expect(call[1].bindings).toContainEqual(
        expect.objectContaining({ name: 'KV_CACHE', resourceId: 'mapped-id' }),
      )
    })

    it('maps the same logical binding differently per connection', async () => {
      const bindingIR: WorkflowIR = {
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            data: { code: 'return env.KV_CACHE.get("key")' },
          },
        ],
      }
      const artifact = adapter.generate(bindingIR)
      for (const resourceId of ['prod-id', 'staging-id']) {
        await adapter.deploy(artifact, {
          ...providerConfig,
          options: {
            ...providerConfig.options,
            ir: bindingIR,
            deploymentConfig: { bindings: { KV_CACHE: { kind: 'kv', resourceId } } },
          },
        })
        const call = vi.mocked(mockDeployer.deploy).mock.lastCall!
        expect(call[1].bindings).toContainEqual(
          expect.objectContaining({ name: 'KV_CACHE', resourceId }),
        )
      }
    })

    it('refuses a deployment connection with an unmapped binding', async () => {
      const bindingIR: WorkflowIR = {
        ...simpleIR,
        nodes: [
          {
            ...simpleIR.nodes[0]!,
            data: { code: 'return env.KV_CACHE.get("key")' },
          },
        ],
      }
      const artifact = adapter.generate(bindingIR)
      const result = await adapter.deploy(artifact, {
        ...providerConfig,
        options: { ...providerConfig.options, ir: bindingIR },
      })
      expect(result.success).toBe(false)
      expect(result.error).toContain('KV_CACHE')
      expect(result.error).toContain('isn’t mapped')
    })

    it.each([
      [
        'a canvas declaration',
        {},
        { resources: [{ name: 'DB', kind: 'd1', provider: 'cloudflare' }] },
      ],
      [
        'a provider profile',
        {},
        { files: [{ path: 'providers/cloudflare.ts', source: PROFILE_DB }] },
      ],
      [
        'an accessor call',
        { code: "import { d1 } from '#awaitstep/cloudflare'; return d1(env, 'DB')" },
        {},
      ],
    ])(
      'refuses a binding from %s that shares its name with a variable',
      async (_where, data, runtime) => {
        const bindingIR = {
          ...simpleIR,
          nodes: [{ ...simpleIR.nodes[0]!, data: { ...simpleIR.nodes[0]!.data, ...data } }],
          runtime,
        } as WorkflowIR
        const artifact = adapter.generate(bindingIR)
        vi.mocked(mockDeployer.deploy).mockClear()
        const result = await adapter.deploy(artifact, {
          ...providerConfig,
          envVars: { DB: { value: 'postgres://example', isSecret: false } },
          options: {
            ...providerConfig.options,
            ir: bindingIR,
            deploymentConfig: { bindings: { DB: { kind: 'd1', resourceId: 'db-id' } } },
          },
        })
        expect(result.success).toBe(false)
        expect(result.error).toContain("Binding 'DB' has the same name as a variable or secret")
        expect(mockDeployer.deploy).not.toHaveBeenCalled()
      },
    )

    it('deploys a variable whose name the legacy env scan only guesses is a binding', async () => {
      const guessedIR: WorkflowIR = {
        ...simpleIR,
        nodes: [{ ...simpleIR.nodes[0]!, data: { code: 'return fetch(env.SERVICE_URL)' } }],
      }
      const artifact = adapter.generate(guessedIR)
      const result = await adapter.deploy(artifact, {
        ...providerConfig,
        envVars: { SERVICE_URL: { value: 'https://example.com', isSecret: false } },
        options: { ...providerConfig.options, ir: guessedIR },
      })
      expect(result.error ?? '').not.toContain('same name')
      expect(result.success).toBe(true)
      const call = vi.mocked(mockDeployer.deploy).mock.lastCall!
      expect(call[1].bindings ?? []).not.toContainEqual(
        expect.objectContaining({ name: 'SERVICE_URL' }),
      )
    })

    it('excludes _BINDING_ID env vars from wrangler vars', async () => {
      const artifact = adapter.generate(simpleIR)
      const configWithBindingIds: ProviderConfig = {
        ...providerConfig,
        envVars: {
          API_URL: { value: 'https://example.com', isSecret: false },
          KV_CACHE_BINDING_ID: { value: 'abc123', isSecret: false },
          DB_MAIN_BINDING_ID: { value: 'def456', isSecret: false },
          SECRET_KEY: { value: 's3cret', isSecret: true },
        },
      }
      await adapter.deploy(artifact, configWithBindingIds)
      const call = vi.mocked(mockDeployer.deploy).mock.lastCall!
      const deployOpts = call[1]
      expect(deployOpts.vars).toEqual({ API_URL: 'https://example.com' })
      expect(deployOpts.secrets).toEqual({ SECRET_KEY: 's3cret' })
    })
  })

  describe('trigger', () => {
    it('returns an instance ID', async () => {
      const result = await adapter.trigger('awaitstep-test', { input: 1 }, providerConfig)
      expect(result.instanceId).toBe('instance-abc')
    })
  })

  // Deleting the Worker alone left its Workflow on the account, inactive, with its sleeping instances.
  describe('destroy', () => {
    const notFound = () => new CloudflareApiError('workflows.api.error.workflow.not_found', 404)
    beforeEach(() => {
      deleted.calls = []
      deleted.workflow = null
      deleted.worker = null
    })
    const destroy = () => adapter.destroy('awaitstep-test', providerConfig)

    it('deletes the Workflow, then the Worker', async () => {
      expect(await destroy()).toEqual({ success: true })
      expect(deleted.calls).toEqual(['workflow awaitstep-test', 'worker awaitstep-test'])
    })

    it('goes on to the Worker when Cloudflare says the Workflow is gone already', async () => {
      deleted.workflow = notFound()
      expect(await destroy()).toEqual({ success: true })
      expect(deleted.calls).toEqual(['workflow awaitstep-test', 'worker awaitstep-test'])
    })

    it('asks a function for its Worker only: its token need not reach Workflows', async () => {
      deleted.workflow = new CloudflareApiError('Authentication error', 403)
      const config = { ...providerConfig, options: { kind: 'script' } }
      expect(await adapter.destroy('awaitstep-test', config)).toEqual({ success: true })
      expect(deleted.calls).toEqual(['worker awaitstep-test'])
    })

    // Whatever words the 404 comes in. A wrong account is still caught: the Worker's delete fails there.
    it('goes on to the Worker on any 404 for the Workflow, and lets the Worker’s delete decide', async () => {
      deleted.workflow = new CloudflareApiError('Not Found', 404)
      deleted.worker = new CloudflareApiError('Authentication error', 403)
      expect(await destroy()).toEqual({ success: false, error: 'Authentication error' })
      expect(deleted.calls).toEqual(['workflow awaitstep-test', 'worker awaitstep-test'])
    })

    it('has nothing left to do when the Worker is gone already', async () => {
      deleted.worker = new CloudflareApiError('This Worker does not exist on your account.', 404)
      expect(await destroy()).toEqual({ success: true })
    })

    it.each([
      ['the Workflow', 'workflow'],
      ['the Worker', 'worker'],
    ] as const)(
      'says it failed when %s could not be deleted, so nothing is recorded as gone',
      async (_n, which) => {
        deleted[which] = new CloudflareApiError('Authentication error', 403)
        expect(await destroy()).toEqual({ success: false, error: 'Authentication error' })
        if (which === 'workflow') expect(deleted.calls).toEqual(['workflow awaitstep-test'])
      },
    )
  })
})

describe('buildQueueConsumers', () => {
  it.each([
    ['no trigger code', undefined],
    ['legacy trigger code with no annotations', 'try { return new Response() } catch(e) {}'],
    ['no @queue handlers', '@fetch function handler(req, env, ctx) { return new Response() }'],
    [
      'an annotation that does not parse (already surfaced by generate)',
      '@fetch function notHandler() {}',
    ],
  ])('returns undefined for %s', (_label, triggerCode) => {
    expect(buildQueueConsumers(triggerCode, undefined)).toBeUndefined()
  })

  it('emits one entry per @queue annotation with no overrides', () => {
    const triggerCode = `
@queue function emails(b, e, c) { /* */ }
@queue function jobs(b, e, c) { /* */ }
`
    const result = buildQueueConsumers(triggerCode, undefined)
    expect(result).toEqual([{ queue: 'emails' }, { queue: 'jobs' }])
  })

  it('merges per-queue settings from deploymentConfig.queueConsumers', () => {
    const triggerCode = `@queue function emails(b, e, c) {}`
    const result = buildQueueConsumers(triggerCode, {
      queueConsumers: [
        {
          queue: 'emails',
          maxBatchSize: 5,
          maxRetries: 1,
          deadLetterQueue: 'emails-dlq',
        },
      ],
    })
    expect(result).toEqual([
      {
        queue: 'emails',
        maxBatchSize: 5,
        maxRetries: 1,
        deadLetterQueue: 'emails-dlq',
      },
    ])
  })

  it('ignores queueConsumers entries that do not match any @queue annotation', () => {
    const triggerCode = `@queue function emails(b, e, c) {}`
    const result = buildQueueConsumers(triggerCode, {
      queueConsumers: [
        { queue: 'emails', maxBatchSize: 25 },
        { queue: 'orphan', maxBatchSize: 100 },
      ],
    })
    expect(result).toEqual([{ queue: 'emails', maxBatchSize: 25 }])
  })

  it('falls back to defaults (no overrides) when deploymentConfig has no entry for a queue', () => {
    const triggerCode = `
@queue function emails(b, e, c) {}
@queue function jobs(b, e, c) {}
`
    const result = buildQueueConsumers(triggerCode, {
      queueConsumers: [{ queue: 'emails', maxBatchSize: 5 }],
    })
    expect(result).toEqual([{ queue: 'emails', maxBatchSize: 5 }, { queue: 'jobs' }])
  })

  it('deployment override matches by either JS function name or CF queue name', () => {
    const triggerCode = `
@queue function marktplaats_processor(b, e, c) { msg.ack() }
`
    // Override keyed by JS function name (what user might naturally type)
    const byJsName = buildQueueConsumers(triggerCode, {
      queueConsumers: [{ queue: 'marktplaats_processor', maxBatchSize: 1 }],
    })
    expect(byJsName).toEqual([{ queue: 'marktplaats-processor', maxBatchSize: 1 }])
    // Override keyed by CF queue name (what shows up in wrangler.json)
    const byCFName = buildQueueConsumers(triggerCode, {
      queueConsumers: [{ queue: 'marktplaats-processor', maxBatchSize: 1 }],
    })
    expect(byCFName).toEqual([{ queue: 'marktplaats-processor', maxBatchSize: 1 }])
  })

  it('applies inline @config block as the per-queue default', () => {
    const triggerCode = `
@queue function emails(b, e, c) {
  @config {
    max_batch_size: 1,
    max_retries: 5,
    dead_letter_queue: "emails-dlq"
  }
  msg.ack()
}
`
    const result = buildQueueConsumers(triggerCode, undefined)
    expect(result).toEqual([
      {
        queue: 'emails',
        maxBatchSize: 1,
        maxRetries: 5,
        deadLetterQueue: 'emails-dlq',
      },
    ])
  })

  it('deploymentConfig override wins over inline @config (per-environment tuning)', () => {
    const triggerCode = `
@queue function emails(b, e, c) {
  @config { max_batch_size: 1, max_retries: 5 }
}
`
    const result = buildQueueConsumers(triggerCode, {
      queueConsumers: [{ queue: 'emails', maxBatchSize: 50 }],
    })
    expect(result).toEqual([
      {
        queue: 'emails',
        maxBatchSize: 50, // override wins
        maxRetries: 5, // from inline @config (not overridden)
      },
    ])
  })

  it('different queues can have different inline @config blocks', () => {
    const triggerCode = `
@queue function emails(b, e, c) {
  @config { max_batch_size: 50 }
}
@queue function jobs(b, e, c) {
  @config { max_batch_size: 1, max_concurrency: 20 }
}
`
    const result = buildQueueConsumers(triggerCode, undefined)
    expect(result).toEqual([
      { queue: 'emails', maxBatchSize: 50 },
      { queue: 'jobs', maxBatchSize: 1, maxConcurrency: 20 },
    ])
  })
})

describe('buildCronTriggers', () => {
  it('returns undefined when neither annotations nor config provide crons', () => {
    expect(buildCronTriggers(undefined, undefined)).toBeUndefined()
    expect(
      buildCronTriggers('try { return new Response() } catch(e) {}', undefined),
    ).toBeUndefined()
  })

  it('unions crons from multiple @scheduled handlers in declaration order', () => {
    const triggerCode = `
@scheduled function morning(controller, env, ctx) {
  @crons ["0 6 * * *"]
}

@scheduled function evening(controller, env, ctx) {
  @crons ["0 18 * * *", "0 20 * * *"]
}
`
    expect(buildCronTriggers(triggerCode, undefined)).toEqual([
      '0 6 * * *',
      '0 18 * * *',
      '0 20 * * *',
    ])
  })

  it('merges deploymentConfig.cronTriggers with annotation crons (annotations first, dedup)', () => {
    const triggerCode = `
@scheduled function nightly(controller, env, ctx) {
  @crons ["0 2 * * *"]
}
`
    const result = buildCronTriggers(triggerCode, {
      cronTriggers: ['0 2 * * *', '*/15 * * * *'],
    })
    // "0 2 * * *" appears once even though both sources list it.
    expect(result).toEqual(['0 2 * * *', '*/15 * * * *'])
  })

  it('uses deploymentConfig.cronTriggers when no annotation handlers are declared', () => {
    expect(buildCronTriggers(undefined, { cronTriggers: ['0 0 * * *'] })).toEqual(['0 0 * * *'])
  })
})

describe('local test warnings', () => {
  it('warns for bindings wrangler dev cannot emulate', () => {
    const ir: WorkflowIR = {
      ...simpleIR,
      runtime: {
        resources: [
          { name: 'AI', kind: 'ai' },
          { name: 'KV_CACHE', kind: 'kv' },
          { name: 'SERVICE_API', kind: 'service' },
        ],
      },
    }
    const warnings = localDevWarnings(ir)
    expect(warnings).toHaveLength(2)
    expect(warnings.join(' ')).toContain('Workers AI binding "AI"')
    expect(warnings.join(' ')).toContain('service binding "SERVICE_API"')
  })
})

describe('Cloudflare capability requirements', () => {
  const adapter = new CloudflareWorkflowsAdapter()

  it('declares the binding kinds a Worker can be given', () => {
    expect(adapter.supportedBindingKinds).toEqual(
      expect.arrayContaining(['kv', 'd1', 'r2', 'queue', 'service', 'workflow']),
    )
  })

  it('reports a declared binding as a requirement', () => {
    const ir: WorkflowIR = {
      ...simpleIR,
      runtime: { resources: [{ name: 'USERS', kind: 'kv' }] },
    }
    expect(adapter.requirements(ir)).toContainEqual({
      kind: 'binding',
      id: 'kv',
      name: 'USERS',
      label: 'KV namespace "USERS"',
    })
  })

  it('reports bindings declared in a profile or discovered from usage', () => {
    const ir: WorkflowIR = {
      ...simpleIR,
      nodes: [
        {
          ...simpleIR.nodes[0]!,
          data: {
            code: "import { kv } from '#awaitstep/cloudflare'\nreturn kv(env, 'KV_USERS').get('a')",
          },
        },
      ],
      runtime: {
        provider: 'cloudflare',
        files: [
          {
            path: 'providers/cloudflare.ts',
            source: [
              "import { defineCloudflare } from '#awaitstep/cloudflare'",
              'export default defineCloudflare({',
              "  bindings: { DB_MAIN: { kind: 'd1' } },",
              '})',
            ].join('\n'),
          },
        ],
      },
    }
    expect(adapter.requirements(ir)).toEqual(
      expect.arrayContaining([
        {
          kind: 'binding',
          id: 'kv',
          name: 'KV_USERS',
          label: 'KV namespace "KV_USERS"',
          nodeId: 'step-1',
        },
        {
          kind: 'binding',
          id: 'd1',
          name: 'DB_MAIN',
          label: 'D1 database "DB_MAIN"',
          path: 'providers/cloudflare.ts',
        },
      ]),
    )
  })

  it('reports profile diagnostics against the file that carries them', () => {
    const ir: WorkflowIR = {
      ...simpleIR,
      runtime: {
        provider: 'cloudflare',
        files: [
          {
            path: 'providers/cloudflare.ts',
            source: [
              "import { defineCloudflare } from '#awaitstep/cloudflare'",
              'export default defineCloudflare({ bindings: { ...base } })',
            ].join('\n'),
          },
        ],
      },
    }
    const result = adapter.validate(ir)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          path: 'runtime.files.providers/cloudflare.ts',
          message: expect.stringContaining('Spreads'),
        }),
      )
    }
  })

  it('reports a sub-workflow binding as a workflow requirement', () => {
    const ir: WorkflowIR = {
      ...simpleIR,
      nodes: [
        ...simpleIR.nodes,
        {
          id: 'sub',
          type: 'sub_workflow',
          name: 'Child',
          position: { x: 0, y: 200 },
          version: '1.0.0',
          provider: 'cloudflare',
          data: { target: 'awaitstep', workflowId: 'wf-child' },
        },
      ],
      edges: [{ id: 'e1', source: 'step-1', target: 'sub' }],
    }
    expect(adapter.requirements(ir)).toContainEqual({
      kind: 'binding',
      id: 'workflow',
      name: 'AWAITSTEP_WF_wf_2d_child',
      label: 'workflow binding "AWAITSTEP_WF_wf_2d_child"',
    })
  })
})

describe('Cloudflare template requirements', () => {
  it('classifies a provider import in a custom-node template', () => {
    const withTemplate = new CloudflareWorkflowsAdapter({
      templateResolver: {
        getTemplate: () =>
          'import { env } from "cloudflare:workers"\nexport default async function() {}',
      },
    })
    const ir: WorkflowIR = {
      ...simpleIR,
      nodes: [{ ...simpleIR.nodes[0]!, type: 'custom-thing' }],
    }
    expect(withTemplate.requirements(ir)).toContainEqual(
      expect.objectContaining({ kind: 'provider', id: 'cloudflare' }),
    )
  })
})

describe('Cloudflare script bundle modules', () => {
  const adapter = new CloudflareWorkflowsAdapter()

  const scriptIr: ScriptIR = {
    kind: 'script',
    metadata: { name: 'scriptflow', version: 1, createdAt: '', updatedAt: '' },
    nodes: [
      {
        id: 'call',
        type: 'sub_script',
        name: 'Call function',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          target: 'cloudflare',
          params: { cf: { scriptName: 'my-func' } },
          url: '/',
          method: 'POST',
        },
      },
    ],
    edges: [],
    entryNodeId: 'call',
  }

  it('declares a sub-script service binding on the script Env', () => {
    const bundle = adapter.generate(scriptIr)
    expect(bundle.files.find((f) => f.path === 'awaitstep/function.ts')!.source).toContain(
      'MY_FUNC: Fetcher;',
    )
  })

  it('emits the provider module a project file imports', () => {
    const bundle = adapter.generate({
      ...scriptIr,
      runtime: {
        files: [{ path: 'lib/kv.ts', source: "export { kv } from '#awaitstep/cloudflare'" }],
      },
    })
    expect(bundle.files.some((file) => file.path === 'awaitstep/cloudflare.ts')).toBe(true)
  })
})

describe('generated Env bindings', () => {
  const adapter = new CloudflareWorkflowsAdapter()

  it('types declared bindings and adds the workflow binding beside them', () => {
    const ir = {
      ...simpleIR,
      runtime: { resources: [{ name: 'DB', kind: 'd1', provider: 'cloudflare' }] },
    } as WorkflowIR
    expect(adapter.envBindings(ir)).toEqual(
      expect.arrayContaining([
        { name: 'DB', type: 'D1Database' },
        { name: 'WORKFLOW', type: 'Workflow' },
      ]),
    )
  })

  it('leaves a workflow with only guessed env names provider-neutral', () => {
    const ir: WorkflowIR = {
      ...simpleIR,
      nodes: [{ ...simpleIR.nodes[0]!, data: { code: 'return [env.DB_HOST, env.SERVICE_URL]' } }],
    }
    expect(adapter.envBindings(ir)).toEqual([])
  })

  it('types the binding a Call Workflow node creates', () => {
    const ir = {
      ...simpleIR,
      nodes: [
        ...simpleIR.nodes,
        {
          id: 'sub',
          type: 'sub_workflow',
          name: 'Child',
          position: { x: 0, y: 200 },
          version: '1.0.0',
          provider: 'cloudflare',
          data: { target: 'awaitstep', workflowId: 'wf-child' },
        },
      ],
      edges: [{ id: 'e1', source: simpleIR.nodes[0]!.id, target: 'sub' }],
    } as WorkflowIR
    const types = adapter.envBindings(ir)
    expect(types.filter((b) => b.type === 'Workflow').length).toBeGreaterThanOrEqual(2)
  })

  it.each([
    [
      'a variable of the same name',
      ['DB'],
      [
        "Binding 'DB' has the same name as a variable or secret: rename one, both are read as env.DB",
      ],
    ],
    ['a <NAME>_BINDING_ID variable, never uploaded', ['DB_BINDING_ID'], []],
  ])('reports %s', (_case, envNames, expected) => {
    const ir = {
      ...simpleIR,
      runtime: { resources: [{ name: 'DB', kind: 'd1', provider: 'cloudflare' }] },
    } as WorkflowIR
    expect(adapter.bindingEnvConflicts(ir, envNames)).toEqual(expected)
  })

  it('does not count a declared secret as a binding that clashes with itself', () => {
    const ir = {
      ...simpleIR,
      runtime: { resources: [{ name: 'API_KEY', kind: 'secret', provider: 'cloudflare' }] },
    } as WorkflowIR
    expect(adapter.bindingEnvConflicts(ir, ['API_KEY'])).toEqual([])
  })
})
