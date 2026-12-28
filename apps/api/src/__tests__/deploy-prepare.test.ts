import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { GeneratedBundle, ProviderConfig } from '@awaitstep/codegen'
import type { DeployLogging } from '@awaitstep/ir'
import { contentHash, handlerModuleScaffold, triggerFetchScaffold } from '@awaitstep/codegen'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { DEPLOY_OVERTAKEN, isDeployError, prepareDeploy } from '../lib/deploy-prepare.js'
import { reconcileTriggerEntries } from '../lib/trigger-entry-files.js'
import { reportClaimsOf } from '../lib/run-report-token.js'
import {
  resetStore,
  TEST_ORG_ID,
  TEST_USER_ID,
  TEST_PROJECT_ID,
  mockDb,
  patchStoredVersion,
} from './helpers.js'

/**
 * Every generate that reaches the real adapter, with the config it was given.
 * The adapter itself is real — the bundle under assertion is the one codegen
 * actually produces.
 */
const generated: { config: ProviderConfig | undefined; bundle: GeneratedBundle }[] = []
/** Switched on by the case that needs it. `vi.hoisted`: the mock below is set up before this file runs. */
const tracks = vi.hoisted(() => ({ on: false }))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          // As a provider whose own runtime keeps its runs' journals and trackers.
          if (property === 'tracksRuns') return tracks.on ? true : undefined
          if (property === 'generate') {
            return (ir: Parameters<typeof adapter.generate>[0], config?: ProviderConfig) => {
              const bundle = adapter.generate(ir, config)
              generated.push({ config, bundle })
              return bundle
            }
          }
          // Credentials are not what this file is about, and verifying them
          // would reach the Cloudflare API.
          if (property === 'verifyCredentials') {
            return () => Promise.resolve({ valid: true })
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const validIR = {
  metadata: {
    name: 'test',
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
      data: { code: 'return 1;' },
    },
  ],
  edges: [],
  entryNodeId: 'step-1',
}

async function seed() {
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Test',
  })
  const version = await mockDb.createVersion({
    id: 'v-1',
    workflowId: 'wf-1',
    ir: JSON.stringify(validIR),
  })
  await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
  await mockDb.createConnection({
    id: 'conn-1',
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    provider: 'cloudflare',
    name: 'CF',
    credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
  })
  return version
}

describe('prepareDeploy', () => {
  beforeEach(async () => {
    resetStore()
    generated.length = 0
    await seed()
  })

  it('generates the bundle once, and ships the bundle it generated', async () => {
    // Two passes meant the code the compile gate checked was not the code
    // that was uploaded: the second pass was the only one holding the
    // deployment config.
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    expect(isDeployError(prepared)).toBe(false)
    if (isDeployError(prepared)) return

    expect(generated).toHaveLength(1)
    expect(prepared.bundle).toBe(generated[0]!.bundle)
  })

  describe('a workflow that calls another', () => {
    // The caller picks Score lead (a workflow) and CRM push (a function) on AwaitStep.
    const calling = (picks: { workflow?: string; fn?: string }) => ({
      ...validIR,
      nodes: [
        validIR.nodes[0],
        {
          ...validIR.nodes[0],
          id: 'call-wf',
          name: 'Score it',
          type: 'sub_workflow',
          data: {
            target: 'awaitstep',
            workflowId: picks.workflow ?? 'wf-score',
            waitForCompletion: false,
          },
        },
        {
          ...validIR.nodes[0],
          id: 'call-fn',
          name: 'Push it',
          type: 'sub_script',
          data: { target: 'awaitstep', scriptId: picks.fn ?? 'fn-crm', method: 'POST', url: '/' },
        },
      ],
      edges: [
        { id: 'e1', source: 'step-1', target: 'call-wf' },
        { id: 'e2', source: 'call-wf', target: 'call-fn' },
      ],
    })

    beforeEach(async () => {
      await mockDb.createWorkflow({
        id: 'wf-score',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Score lead',
      })
      await mockDb.createWorkflow({
        id: 'fn-crm',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'CRM push',
        kind: 'script',
      })
      patchStoredVersion('v-1', { ir: JSON.stringify(calling({})) })
    })

    async function liveOnCf(
      workflowId: string,
      extra: { deployedName?: string; entryClass?: string },
    ) {
      await mockDb.createDeployment({
        id: `d-${workflowId}`,
        workflowId,
        versionId: `v-${workflowId}`,
        versionNumber: 3,
        connectionId: 'conn-1',
        serviceName: `awaitstep-${workflowId}`,
        status: 'success',
      })
      await mockDb.settleDeployment(`d-${workflowId}`, {
        status: 'success',
        serviceName: `awaitstep-${workflowId}`,
        ...extra,
      })
    }

    const deploy = async () =>
      prepareDeploy({
        db: mockDb,
        workflow: (await mockDb.getWorkflowById('wf-1'))!,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
      })

    it('binds each pick as its newest deploy on the account left it', async () => {
      await liveOnCf('wf-score', { deployedName: 'awaitstep-wf-score', entryClass: 'ScoreLead' })
      await liveOnCf('fn-crm', {})
      const prepared = await deploy()
      if (isDeployError(prepared)) throw new Error(prepared.error)
      expect(prepared.providerConfig.options?.['callTargets']).toEqual({
        'wf-score': {
          name: 'Score lead',
          serviceName: 'awaitstep-wf-score',
          deployedName: 'awaitstep-wf-score',
          entryClass: 'ScoreLead',
        },
        'fn-crm': { name: 'CRM push', serviceName: 'awaitstep-fn-crm' },
      })
    })

    it.each([
      [
        'not deployed to the account',
        async () => liveOnCf('fn-crm', {}),
        'Score lead isn’t deployed to CF. Deploy it there first.',
      ],
      [
        'the wrong kind',
        async () => {
          await liveOnCf('fn-crm', {})
          patchStoredVersion('v-1', { ir: JSON.stringify(calling({ workflow: 'fn-crm' })) })
        },
        'CRM push is a function, not a workflow. Call it with Call Function.',
      ],
    ])('refuses a pick %s, naming it and the account', async (_, arrange, message) => {
      await arrange()
      const refused = await deploy()
      expect(isDeployError(refused) && refused).toMatchObject({ status: 400, error: message })
    })

    describe('whose live version requires inputs', () => {
      const EMAIL = { name: 'email', type: 'string' }
      // Score lead's version live on CF takes an email; its current one takes nothing.
      beforeEach(async () => {
        await mockDb.createVersion({
          id: 'v-wf-score',
          workflowId: 'wf-score',
          ir: JSON.stringify({ ...validIR, trigger: { inputs: [EMAIL] } }),
        })
        await liveOnCf('wf-score', { deployedName: 'awaitstep-wf-score', entryClass: 'ScoreLead' })
        await liveOnCf('fn-crm', {})
      })

      const callingWith = (data: Record<string, unknown>) => {
        const ir = calling({})
        Object.assign(ir.nodes[1]!.data, data)
        patchStoredVersion('v-1', { ir: JSON.stringify(ir) })
      }

      it('refuses a call set as a form that leaves one out, naming it and the account', async () => {
        callingWith({ inputs: { colour: 'red' } })
        const refused = await deploy()
        expect(isDeployError(refused) && refused).toMatchObject({
          status: 400,
          error: 'Score lead on CF needs "email", which this call leaves out.',
        })
      })

      it.each([
        ['reads a JSON body', 'POST', 'CRM push on CF needs "email", which this call leaves out.'],
        ['reads the query string', 'GET', null],
      ])('checks a Call Function to a function that %s', async (_, method, error) => {
        await mockDb.createVersion({
          id: 'v-fn-crm',
          workflowId: 'fn-crm',
          ir: JSON.stringify({ ...validIR, trigger: { inputs: [EMAIL], http: { method } } }),
        })
        await liveOnCf('fn-crm', {})
        const ir = calling({})
        Object.assign(ir.nodes[1]!.data, { inputs: { email: '{{trigger.email}}' } })
        Object.assign(ir.nodes[2]!.data, { inputs: {} })
        patchStoredVersion('v-1', { ir: JSON.stringify(ir) })
        const prepared = await deploy()
        expect(isDeployError(prepared) ? prepared.error : null).toBe(error)
      })

      it.each([
        ['sends it', { inputs: { email: '{{trigger.email}}' } }],
        ['is written as code', { input: '{ email: "a@b.co" }' }],
      ])('deploys a call that %s', async (_, data) => {
        callingWith(data)
        const prepared = await deploy()
        expect(isDeployError(prepared) ? prepared.error : null).toBeNull()
      })
    })
  })

  describe('where its runs are reported', () => {
    const runReports = { url: 'https://api.example.com/api/run-reports', secret: 'a-test-secret' }

    async function deployOf() {
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
        runReports,
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      return prepared
    }

    it('is given to the deploy, its token as a secret that names this version and this deploy and no other', async () => {
      const prepared = await deployOf()
      const { envVars } = prepared.providerConfig
      expect(envVars!['AWAITSTEP_REPORT_URL']).toEqual({ value: runReports.url, isSecret: false })
      const token = envVars!['AWAITSTEP_REPORT_TOKEN']!
      expect(token.isSecret).toBe(true)
      expect(prepared.reports).toBe(true)
      expect(prepared.deploymentId).toMatch(/^.{21}$/)
      expect(reportClaimsOf(token.value.split('.')[0]!)).toEqual({
        organizationId: TEST_ORG_ID,
        workflowId: 'wf-1',
        connectionId: 'conn-1',
        versionId: 'v-1',
        versionNumber: 1,
        key: prepared.deploymentId,
      })
      // Each deploy made ready is its own.
      expect((await deployOf()).deploymentId).not.toBe(prepared.deploymentId)
    })

    it('is nowhere in what is generated or kept of the deploy', async () => {
      const prepared = await deployOf()
      const { value } = prepared.providerConfig.envVars!['AWAITSTEP_REPORT_TOKEN']!
      const { providerConfig, adapter: _adapter, ...kept } = prepared
      expect(JSON.stringify(kept)).not.toContain(value)
      expect(JSON.stringify(providerConfig.options)).not.toContain(value)
    })

    it('is not given to a provider that tracks its runs itself: its code gets no address and no token', async () => {
      tracks.on = true
      try {
        const prepared = await deployOf()
        expect(prepared.providerConfig.envVars ?? {}).toEqual({})
        expect(prepared.reports).toBe(false)
      } finally {
        tracks.on = false
      }
    })

    it('is not given where nothing is reported', async () => {
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      expect(prepared.providerConfig.envVars ?? {}).toEqual({})
      expect(JSON.stringify(prepared.bundle)).not.toContain('awaitstepReport')
      expect(prepared.reports).toBe(false)
    })
  })

  // A function reports each call it answers, and one whose reports could not arrive is given nowhere to
  // send them: the calls the app makes to it are recorded by the app either way.
  describe('where a function’s calls are reported', () => {
    const runReports = { url: 'https://api.example.com/api/run-reports', secret: 'a-test-secret' }
    const functionIr = {
      kind: 'script',
      metadata: { name: 'digest', version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }, // prettier-ignore
      nodes: [
        { id: 'count', type: 'step', name: 'count', position: { x: 0, y: 0 }, version: '1.0.0', provider: 'cloudflare', data: { code: 'return 1;' } }, // prettier-ignore
      ],
      edges: [],
      entryNodeId: 'count',
    }

    beforeEach(async () => {
      await mockDb.createWorkflow({ id: 'fn-1', projectId: TEST_PROJECT_ID, createdBy: TEST_USER_ID, name: 'Digest', kind: 'script' }) // prettier-ignore
      const version = await mockDb.createVersion({ id: 'v-fn', workflowId: 'fn-1', ir: JSON.stringify(functionIr) }) // prettier-ignore
      await mockDb.updateWorkflow('fn-1', { currentVersionId: version.id })
    })

    async function deployOf(reports: typeof runReports & { unreachable?: true }) {
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow: (await mockDb.getWorkflowById('fn-1'))!,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
        runReports: reports,
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      return prepared
    }

    it('is given to its deploy, whose code then reports', async () => {
      const prepared = await deployOf(runReports)
      const { envVars } = prepared.providerConfig
      expect(envVars!['AWAITSTEP_REPORT_URL']).toEqual({ value: runReports.url, isSecret: false })
      expect(reportClaimsOf(envVars!['AWAITSTEP_REPORT_TOKEN']!.value.split('.')[0]!)).toMatchObject({ workflowId: 'fn-1', key: prepared.deploymentId }) // prettier-ignore
      expect(prepared.reports).toBe(true)
      expect(JSON.stringify(prepared.bundle)).toContain('awaitstepReportedHandlers(')
    })

    it('is not given where the platform could not reach it: no address, no token, no reporter', async () => {
      const prepared = await deployOf({ ...runReports, unreachable: true })
      expect(prepared.providerConfig.envVars ?? {}).toEqual({})
      expect(prepared.reports).toBe(false)
      expect(JSON.stringify(prepared.bundle)).not.toContain('awaitstepReported')
      // Nor is the deploy warned that runs stay queued: a function has none that wait to be heard of.
      expect(prepared.warnings).toEqual([])
    })
  })

  it('carries a v2 workflow cron into the deployment config', async () => {
    const legacy = {
      ...validIR,
      trigger: { type: 'cron', expression: '0 * * * *' },
      runtime: {
        files: [
          {
            path: 'handlers/scheduled.ts',
            source: 'export default async function handler() { return undefined }\n',
          },
        ],
      },
    }
    const v2 = await mockDb.createVersion({
      id: 'v-2',
      workflowId: 'wf-1',
      ir: JSON.stringify(legacy),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: v2.id })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    expect(isDeployError(prepared)).toBe(false)
    if (isDeployError(prepared)) return
    expect(prepared.resolvedDeploymentConfig).toMatchObject({
      cronTriggers: ['0 * * * *'],
    })
  })

  it.each([
    [
      'deploys the Trigger node schedules in place of any sent in the deploy settings',
      {
        inputs: [],
        http: { method: 'POST' },
        schedules: [{ cron: '0 9 * * *', timezone: 'Europe/Amsterdam' }],
      },
      [{ cron: '0 9 * * *', timezone: 'Europe/Amsterdam' }],
    ],
    ['deploys no schedules for a workflow without a trigger', undefined, undefined],
  ])('%s', async (_name, trigger, expected) => {
    const version = await mockDb.createVersion({
      id: 'v-trigger',
      workflowId: 'wf-1',
      ir: JSON.stringify({ ...validIR, ...(trigger && { trigger }) }),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
      deploymentConfig: { cronTriggers: ['*/5 * * * *'] },
    })
    if (isDeployError(prepared)) throw new Error(prepared.error)
    expect((prepared.resolvedDeploymentConfig as { cronTriggers?: unknown }).cronTriggers).toEqual(
      expected,
    )
  })

  it.each([
    ['bundles zod for the Trigger node validator', undefined, { zod: '^4.6.7' }],
    ['refuses a project that pins zod 3 beside a Trigger node', { zod: '^3.23.0' }, null],
  ])('%s', async (_name, dependencies, expected) => {
    const version = await mockDb.createVersion({
      id: 'v-zod',
      workflowId: 'wf-1',
      ir: JSON.stringify({
        ...validIR,
        trigger: { inputs: [{ name: 'email', type: 'string' }], http: { method: 'POST' } },
        ...(dependencies && { runtime: { dependencies } }),
      }),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    if (expected === null) {
      expect(isDeployError(prepared) && prepared.error).toContain('zod 4')
      return
    }
    if (isDeployError(prepared)) throw new Error(prepared.error)
    expect(prepared.providerConfig.options?.dependencies).toMatchObject(expected)
  })

  it('refuses a handler that imports #awaitstep/trigger once the Trigger node is gone', async () => {
    const version = await mockDb.createVersion({
      id: 'v-orphan',
      workflowId: 'wf-1',
      ir: JSON.stringify(validIR),
    })
    await mockDb.upsertWorkflowFile({
      id: 'f-orphan',
      workflowId: 'wf-1',
      hash: 'h-orphan',
      size: 80,
      path: 'handlers/fetch.ts',
      source:
        'import httpTrigger from "#awaitstep/trigger";\nexport default (c) => httpTrigger(c);\n',
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    expect(isDeployError(prepared) && prepared.error).toMatch(
      /handlers\/fetch.ts imports #awaitstep\/trigger, but this workflow has no Trigger node/,
    )
  })

  it('runs the Trigger node of a project last saved before its entry files followed it', async () => {
    const stock = handlerModuleScaffold({ kind: 'fetch', target: 'workflow' })
    const version = await mockDb.createVersion({
      id: 'v-stale',
      workflowId: 'wf-1',
      ir: JSON.stringify({ ...validIR, trigger: { inputs: [], http: { method: 'POST' } } }),
    })
    await mockDb.upsertWorkflowFile({
      id: 'f-stale',
      workflowId: 'wf-1',
      hash: contentHash(stock),
      size: stock.length,
      path: 'handlers/fetch.ts',
      source: stock,
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    if (isDeployError(prepared)) throw new Error(prepared.error)
    const stored = await mockDb.getWorkflowFile('wf-1', 'handlers/fetch.ts')
    expect(stored?.source).toBe(triggerFetchScaffold())
  })

  it('runs the node’s files but writes nothing once a save changed the version it read', async () => {
    const stock = handlerModuleScaffold({ kind: 'fetch', target: 'workflow' })
    const withNode = JSON.stringify({
      ...validIR,
      trigger: { inputs: [], http: { method: 'POST' } },
    })
    await mockDb.createVersion({ id: 'v-read', workflowId: 'wf-1', ir: withNode })
    const file = await mockDb.upsertWorkflowFile({
      id: 'f-stale',
      workflowId: 'wf-1',
      hash: contentHash(stock),
      size: stock.length,
      path: 'handlers/fetch.ts',
      source: stock,
    })
    // The run read the version with the node; a save has since removed it in place.
    const files = await reconcileTriggerEntries(mockDb, {
      workflowId: 'wf-1',
      version: { id: 'v-read', ir: JSON.stringify({ ...validIR, trigger: { inputs: [] } }) },
      ir: JSON.parse(withNode),
      files: [file],
      legacyTriggerCode: false,
    })
    expect(files.find((f) => f.path === 'handlers/fetch.ts')?.source).toBe(triggerFetchScaffold())
    expect((await mockDb.getWorkflowFile('wf-1', 'handlers/fetch.ts'))?.source).toBe(stock)
  })

  it('bakes the resolved deployment config into that one bundle', async () => {
    // Retention is the part of the deployment config that generation reads —
    // it becomes a const in the entry, so the bundle either carries the
    // configured value or it was generated without the config.
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
      deploymentConfig: { retention: { successRetention: '1 day', errorRetention: '2 days' } },
    })
    expect(isDeployError(prepared)).toBe(false)
    if (isDeployError(prepared)) return

    expect(generated).toHaveLength(1)
    const workflowModule = prepared.bundle.files.find((f) => f.path === 'awaitstep/workflow.ts')!
    expect(workflowModule.source).toContain('export const AWAITSTEP_RETENTION')
    expect(workflowModule.source).toContain('1 day')
    expect(workflowModule.source).toContain('2 days')
    // And the config travelled with the generate, not only with the deploy.
    const options = generated[0]!.config?.options as { deploymentConfig?: unknown }
    expect(options.deploymentConfig).toMatchObject({
      retention: { successRetention: '1 day' },
    })
  })

  it('defaults the retention when no config is stored', async () => {
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    if (isDeployError(prepared)) throw new Error(prepared.error)
    const workflowModule = prepared.bundle.files.find((f) => f.path === 'awaitstep/workflow.ts')!
    expect(workflowModule.source).toContain('7 days')
  })

  it('deploys a workflow with no workers.dev URL when no config is stored (D-9)', async () => {
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    if (isDeployError(prepared)) throw new Error(prepared.error)
    expect(prepared.resolvedDeploymentConfig).toMatchObject({
      workersDev: false,
      previewUrls: false,
    })
  })

  it('keeps workers.dev off for a deploy whose config leaves it out', async () => {
    // An API deploy may send only what it changes; the rest is the kind's defaults.
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
      deploymentConfig: { compatibilityDate: '2026-11-01' },
    })
    if (isDeployError(prepared)) throw new Error(prepared.error)
    expect(prepared.resolvedDeploymentConfig).toMatchObject({
      compatibilityDate: '2026-11-01',
      workersDev: false,
      previewUrls: false,
    })
  })

  it('fills a stored config that predates a setting from the defaults', async () => {
    await mockDb.upsertDeploymentConfig({
      id: 'dc-1',
      workflowId: 'wf-1',
      connectionId: 'conn-1',
      provider: 'cloudflare',
      config: JSON.stringify({ compatibilityDate: '2026-01-01' }),
    })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    if (isDeployError(prepared)) throw new Error(prepared.error)
    expect(prepared.resolvedDeploymentConfig).toMatchObject({
      compatibilityDate: '2026-01-01',
      workersDev: false,
    })
  })

  describe('what a deployed Worker records', () => {
    // Cloudflare bills for the logs and traces it keeps, so a deploy that says
    // nothing must not need someone to turn that off per workflow.
    const BUILT_IN = {
      enabled: true,
      head_sampling_rate: 1,
      logs: {
        enabled: true,
        head_sampling_rate: 1,
        persist: false,
        invocation_logs: true,
      },
      traces: { enabled: true, persist: false, head_sampling_rate: 1 },
    }

    // Deployed as the Deploy page does: its settings are kept once the deploy succeeds.
    async function deploy(
      extra: { deployLogging?: DeployLogging; deploymentConfig?: Record<string, unknown> } = {},
    ) {
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
        saveConfig: true,
        ...extra,
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      return prepared
    }

    function observabilityOf(prepared: {
      rememberedConfig?: Record<string, unknown>
      resolvedDeploymentConfig: unknown
    }) {
      const resolved = prepared.resolvedDeploymentConfig as { observability?: unknown }
      if (!prepared.rememberedConfig) throw new Error('The deploy was asked to keep its settings')
      return {
        resolved: resolved.observability,
        remembered: prepared.rememberedConfig.observability,
      }
    }

    it('records logs and traces without keeping them, when nothing says otherwise', async () => {
      const prepared = await deploy()
      expect(observabilityOf(prepared).resolved).toEqual(BUILT_IN)
      // Remembered without it: the workflow keeps following the instance's default.
      expect(observabilityOf(prepared).remembered).toBeUndefined()
    })

    it('uses what the instance says when it chose a default', async () => {
      const logging = {
        logs: true,
        traces: false,
        keepLogs: true,
        keepTraces: false,
        invocationLogs: false,
      }
      const prepared = await deploy({ deployLogging: logging })
      expect(observabilityOf(prepared).resolved).toEqual({
        enabled: true,
        head_sampling_rate: 1,
        logs: {
          enabled: true,
          head_sampling_rate: 1,
          persist: true,
          invocation_logs: false,
        },
        traces: { enabled: false, persist: false, head_sampling_rate: 1 },
      })
      expect(observabilityOf(prepared).remembered).toBeUndefined()
    })

    it('keeps a workflow’s own logging over the instance default', async () => {
      await mockDb.upsertDeploymentConfig({
        id: 'dc-1',
        workflowId: 'wf-1',
        connectionId: 'conn-1',
        provider: 'cloudflare',
        config: JSON.stringify({
          observability: {
            logs: {
              enabled: true,
              head_sampling_rate: 1,
              persist: false,
              invocation_logs: false,
            },
            traces: { enabled: true, persist: true, head_sampling_rate: 1 },
          },
        }),
      })
      const logging = {
        logs: true,
        traces: true,
        keepLogs: true,
        keepTraces: true,
        invocationLogs: true,
      }
      const prepared = await deploy({ deployLogging: logging })
      expect(observabilityOf(prepared).resolved).toEqual({
        logs: {
          enabled: true,
          head_sampling_rate: 1,
          persist: false,
          invocation_logs: false,
        },
        traces: { enabled: true, persist: true, head_sampling_rate: 1 },
      })
      // Its own logging is remembered, so a later default change leaves it alone.
      expect(observabilityOf(prepared).remembered).toEqual(observabilityOf(prepared).resolved)
    })

    it('does not remember logging a request only echoed from the default', async () => {
      // The settings page sends the defaults it showed, so a deploy that changed
      // nothing must not turn today's default into this workflow's own setting.
      const prepared = await deploy({ deploymentConfig: { observability: BUILT_IN } })
      expect(observabilityOf(prepared).resolved).toEqual(BUILT_IN)
      expect(observabilityOf(prepared).remembered).toBeUndefined()
    })

    it('deploys the job’s logging when the deploy sends it', async () => {
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
        saveConfig: true,
        deploymentConfig: {
          observability: { logs: { enabled: false }, traces: { enabled: false } },
        },
        deployLogging: {
          logs: true,
          traces: true,
          keepLogs: true,
          keepTraces: true,
          invocationLogs: true,
        },
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      const logging = { logs: { enabled: false }, traces: { enabled: false } }
      expect(observabilityOf(prepared).resolved).toEqual(logging)
      // Logging the deploy sent itself is the workflow's, not the default's.
      expect(observabilityOf(prepared).remembered).toEqual(logging)
    })

    it('hands a workflow back to the default when its logging is set back to it', async () => {
      await mockDb.upsertDeploymentConfig({
        id: 'dc-1',
        workflowId: 'wf-1',
        connectionId: 'conn-1',
        provider: 'cloudflare',
        config: JSON.stringify({
          observability: { logs: { enabled: true, persist: true }, traces: { enabled: false } },
        }),
      })
      // Reset to defaults on the Deploy page sends the default it showed.
      const prepared = await deploy({ deploymentConfig: { observability: BUILT_IN } })
      expect(observabilityOf(prepared).resolved).toEqual(BUILT_IN)
      expect(observabilityOf(prepared).remembered).toBeUndefined()
    })

    it('reads the logging switch turned on as the install’s default, and leaves it to it', async () => {
      const logging = {
        logs: true,
        traces: true,
        keepLogs: true,
        keepTraces: false,
        invocationLogs: false,
      }
      // The Deploy page's "Logs and traces" switch sends `true` when turned back on.
      const prepared = await deploy({
        deployLogging: logging,
        deploymentConfig: { observability: true },
      })
      expect(observabilityOf(prepared).resolved).toEqual({
        enabled: true,
        head_sampling_rate: 1,
        logs: { enabled: true, head_sampling_rate: 1, persist: true, invocation_logs: false },
        traces: { enabled: true, persist: false, head_sampling_rate: 1 },
      })
      expect(observabilityOf(prepared).remembered).toBeUndefined()
    })
  })

  it('deploys on the defaults when the saved settings can’t be read', async () => {
    for (const config of ['not json', 'null', '[]']) {
      await mockDb.upsertDeploymentConfig({
        id: 'dc-1',
        workflowId: 'wf-1',
        connectionId: 'conn-1',
        provider: 'cloudflare',
        config,
      })
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      expect(prepared.resolvedDeploymentConfig).toMatchObject({ workersDev: false })
    }
  })

  it('keeps workers.dev on when the deploy asks for it', async () => {
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
      deploymentConfig: { workersDev: true },
    })
    if (isDeployError(prepared)) throw new Error(prepared.error)
    expect(prepared.resolvedDeploymentConfig).toMatchObject({ workersDev: true })
  })

  // sc-644: with no version named, the current one goes out, and its lock holds the same.
  it.each([
    ['named', 'v-1'],
    ['not named (the current one)', undefined],
  ])('refuses a locked version %s before generating anything', async (_, versionId) => {
    patchStoredVersion('v-1', { locked: 1 })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    expect(workflow.currentVersionId).toBe('v-1')
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
      ...(versionId && { versionId }),
    })
    expect(isDeployError(prepared) && prepared).toMatchObject({
      status: 400,
      error: 'This version is locked. Unlock it in the dashboard before you deploy.',
    })
    expect(generated).toHaveLength(0)
  })

  it('reads the account, its lock and its saved settings in one call, and the version once', async () => {
    const account = vi.spyOn(mockDb, 'getConnectionForDeploy')
    const settings = vi.spyOn(mockDb, 'getDeploymentConfig')
    const named = vi.spyOn(mockDb, 'getWorkflowVersion')
    const newest = vi.spyOn(mockDb, 'getLatestVersionForSave')
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const deployWith = (versionId?: string) =>
      prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
        ...(versionId && { versionId }),
      })
    // The newest version, then one asked for by id: each is read once, by its own read.
    for (const [versionId, reads] of [
      [undefined, { named: 0, newest: 1 }],
      ['v-1', { named: 1, newest: 0 }],
    ] as const) {
      account.mockClear()
      named.mockClear()
      newest.mockClear()
      expect(isDeployError(await deployWith(versionId))).toBe(false)
      expect(account).toHaveBeenCalledTimes(1)
      expect(named).toHaveBeenCalledTimes(reads.named)
      expect(newest).toHaveBeenCalledTimes(reads.newest)
    }
    expect(settings).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  // sc-738: what goes out is what the deployed version holds.
  describe('the files a deploy ships', () => {
    const greeting = { path: 'lib/greeting.ts', source: 'export const greeting = "hi"\n' }

    const writeFile = (file: { path: string; source: string }) =>
      mockDb.upsertWorkflowFile({
        id: `f-${file.path}`,
        workflowId: 'wf-1',
        hash: contentHash(file.source),
        size: file.source.length,
        ...file,
      })
    const wentOut = (versionId: string, status = 'success') =>
      mockDb.createDeployment({
        id: `dep-${versionId}-${status}`,
        workflowId: 'wf-1',
        versionId,
        versionNumber: 1,
        connectionId: 'conn-1',
        serviceName: 'svc',
        status,
      })
    async function deploy(versionId?: string) {
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: 'u-deployer',
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
        ...(versionId && { versionId }),
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      return prepared
    }
    /** The files a stored version holds. */
    async function heldBy(versionId: string) {
      const version = (await mockDb.getWorkflowVersion('wf-1', versionId))!
      const files = (JSON.parse(version.ir) as { runtime?: { files?: { path: string }[] } }).runtime
        ?.files
      return (files ?? []).map((file) => file.path)
    }
    const shippedBy = (prepared: { ir: { runtime?: { files?: { path: string }[] } } }) =>
      (prepared.ir.runtime?.files ?? []).map((file) => file.path)
    const versionCount = async () => (await mockDb.listVersionsByWorkflow('wf-1')).data.length

    it('saves a file change into a newest version that never went out, and ships that version', async () => {
      await writeFile(greeting)
      const prepared = await deploy()
      expect(prepared.versionId).toBe('v-1')
      expect(shippedBy(prepared)).toEqual([greeting.path])
      expect(await heldBy('v-1')).toEqual([greeting.path])
      expect(prepared.warnings).toEqual([
        'Files changed after v1 was saved. They were saved into it before it went out.',
      ])
    })

    // A key or grant that may deploy but not write: saving a version is not its to do.
    it('deploys the newest version as it was saved for a caller who may not save files', async () => {
      await writeFile(greeting)
      const saving = vi.spyOn(mockDb, 'saveVersion')
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: 'u-deployer',
        saveFiles: false,
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
      })
      if (isDeployError(prepared)) throw new Error(prepared.error)
      expect(saving).not.toHaveBeenCalled()
      saving.mockRestore()
      expect(prepared.versionId).toBe('v-1')
      expect(shippedBy(prepared)).toEqual([])
      expect(await heldBy('v-1')).toEqual([])
      expect((await mockDb.getWorkflowVersion('wf-1', 'v-1'))!.createdBy).not.toBe('u-deployer')
      expect(prepared.warnings).toEqual([
        'v1 was deployed as it was saved. Files changed since are not in it: saving them into a version takes permission to change the workflow.',
      ])
    })

    it('saves a file change as the next version once the newest went out, deploys that one and says so', async () => {
      await wentOut('v-1')
      await writeFile(greeting)
      const prepared = await deploy()
      expect(prepared.versionNumber).toBe(2)
      expect(prepared.versionId).not.toBe('v-1')
      expect(shippedBy(prepared)).toEqual([greeting.path])
      expect(await heldBy(prepared.versionId)).toEqual([greeting.path])
      // The version that went out before is kept as it shipped, and the new one is the deployer's.
      expect(await heldBy('v-1')).toEqual([])
      const made = (await mockDb.getWorkflowVersion('wf-1', prepared.versionId))!
      expect(made.createdBy).toBe('u-deployer')
      expect((await mockDb.getWorkflowById('wf-1'))!.currentVersionId).toBe(prepared.versionId)
      expect(prepared.warnings).toEqual([
        'Files changed after v1 was saved. They were saved as v2, the version deployed.',
      ])
      // Nothing changed since: the next deploy is of the same version, and makes none.
      const again = await deploy()
      expect(again.versionId).toBe(prepared.versionId)
      expect(again.warnings).toEqual([])
      expect(await versionCount()).toBe(2)
    })

    it('deploys a version asked for as it was saved, and says files changed since', async () => {
      await wentOut('v-1')
      await writeFile(greeting)
      const prepared = await deploy('v-1')
      expect(prepared.versionId).toBe('v-1')
      expect(shippedBy(prepared)).toEqual([])
      expect(await heldBy('v-1')).toEqual([])
      expect(await versionCount()).toBe(1)
      expect(prepared.warnings).toEqual([
        'v1 was deployed as it was saved. Files changed since are not in it: deploy the latest to include them.',
      ])
    })

    it('leaves a file written after its files were saved out of the deploy', async () => {
      await writeFile(greeting)
      const save = mockDb.saveVersion.bind(mockDb)
      const saving = vi.spyOn(mockDb, 'saveVersion').mockImplementation(async (unit) => {
        const outcome = await save(unit)
        await writeFile({ path: 'lib/late.ts', source: 'export const late = true\n' })
        return outcome
      })
      const prepared = await deploy()
      saving.mockRestore()
      expect(shippedBy(prepared)).toEqual([greeting.path])
      expect(await heldBy(prepared.versionId)).toEqual([greeting.path])
    })

    it('takes the files as a set: a version that lists them in another order holds them', async () => {
      const other = { path: 'handlers/extra.ts', source: 'export const extra = 1\n' }
      patchStoredVersion('v-1', {
        ir: JSON.stringify({ ...validIR, runtime: { files: [greeting, other] } }),
      })
      await wentOut('v-1')
      await writeFile(greeting)
      await writeFile(other)
      for (const versionId of [undefined, 'v-1']) {
        const prepared = await deploy(versionId)
        expect(prepared.versionId).toBe('v-1')
        expect(prepared.warnings).toEqual([])
      }
      expect(await versionCount()).toBe(1)
    })

    it('answers 409 when saves keep landing while its files are being saved', async () => {
      await writeFile(greeting)
      // Every write of this deploy loses to another save.
      const saving = vi
        .spyOn(mockDb, 'saveVersion')
        .mockResolvedValue({ version: null, filesWritten: 0 })
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: 'u-deployer',
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
      })
      saving.mockRestore()
      expect(prepared).toEqual({ error: DEPLOY_OVERTAKEN, status: 409 })
      expect(generated).toHaveLength(0)
    })

    it('hands the deploy’s record the text it was built from', async () => {
      await writeFile(greeting)
      const prepared = await deploy()
      expect(prepared.versionText).toBe((await mockDb.getWorkflowVersion('wf-1', 'v-1'))!.ir)
    })

    it('refuses a locked newest version before saving a file into it', async () => {
      patchStoredVersion('v-1', { locked: 1 })
      await writeFile(greeting)
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: 'u-deployer',
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-1',
      })
      expect(isDeployError(prepared) && prepared.status).toBe(400)
      expect(await heldBy('v-1')).toEqual([])
    })

    it('saves nothing for an account that is not the project’s', async () => {
      await writeFile(greeting)
      const workflow = (await mockDb.getWorkflowById('wf-1'))!
      const prepared = await prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: 'u-deployer',
        projectId: TEST_PROJECT_ID,
        connectionId: 'conn-none',
      })
      expect(isDeployError(prepared) && prepared.status).toBe(404)
      expect(await heldBy('v-1')).toEqual([])
    })
  })

  it('refuses replacing a locked version only on the account that runs it', async () => {
    await mockDb.createVersion({ id: 'v-2', workflowId: 'wf-1', ir: JSON.stringify(validIR) })
    // The lock is read with the account: only an account of the organization can hold one.
    await mockDb.createConnection({
      id: 'conn-2',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'CF two',
      credentials: JSON.stringify({ accountId: 'acct-2', apiToken: 'token' }),
    })
    await mockDb.createDeployment({
      id: 'dep-locked',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-2',
      serviceName: 'svc',
      status: 'success',
    })
    patchStoredVersion('v-1', { locked: 1 })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepare = (connectionId: string) =>
      prepareDeploy({
        db: mockDb,
        workflow,
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
        projectId: TEST_PROJECT_ID,
        connectionId,
        versionId: 'v-2',
      })
    const refused = await prepare('conn-2')
    expect(isDeployError(refused) && [refused.status, refused.error]).toEqual([
      400,
      'The version deployed on this account is locked. Unlock it in the dashboard before you deploy.',
    ])
    // conn-1 runs nothing locked: v-2 goes out there.
    expect(isDeployError(await prepare('conn-1'))).toBe(false)
  })

  it('says another workflow’s version is not found, before anything about its lock', async () => {
    await mockDb.createWorkflow({
      id: 'wf-2',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Other',
    })
    await mockDb.createVersion({ id: 'v-other', workflowId: 'wf-2', ir: JSON.stringify(validIR) })
    patchStoredVersion('v-other', { locked: 1 })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!
    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
      versionId: 'v-other',
    })
    expect(isDeployError(prepared) && [prepared.status, prepared.error]).toEqual([
      404,
      'Version not found',
    ])
    expect(generated).toHaveLength(0)
  })

  it('refuses a workflow that needs another provider, before generating', async () => {
    const providerIR = {
      ...validIR,
      nodes: [
        {
          ...validIR.nodes[0]!,
          data: { code: "import { inngest } from '#awaitstep/inngest'\nreturn 1;" },
        },
      ],
    }
    const version = await mockDb.createVersion({
      id: 'v-inngest',
      workflowId: 'wf-1',
      ir: JSON.stringify(providerIR),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    const workflow = (await mockDb.getWorkflowById('wf-1'))!

    const prepared = await prepareDeploy({
      db: mockDb,
      workflow,
      organizationId: TEST_ORG_ID,
      userId: TEST_USER_ID,
      projectId: TEST_PROJECT_ID,
      connectionId: 'conn-1',
    })
    expect(isDeployError(prepared)).toBe(true)
    if (!isDeployError(prepared)) return
    expect(prepared.status).toBe(400)
    expect(prepared.error).toContain('Can’t deploy to cloudflare')
    expect(prepared.error).toContain('#awaitstep/inngest')
    // The artifact was never built: the constraint is known before generation.
    expect(generated).toHaveLength(0)
  })
})
