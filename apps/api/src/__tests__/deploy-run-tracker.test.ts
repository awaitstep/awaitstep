import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GeneratedBundle, ProviderConfig } from '@awaitstep/codegen'
import { reportCredentials, signedHeaders } from '@awaitstep/sdk'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import {
  REPORTS_UNENCRYPTED,
  REPORTS_UNREACHABLE,
  runReportsAt,
} from '../lib/run-report-address.js'
import { signReportToken } from '../lib/run-report-token.js'
import { runDelivery } from './fixtures/run-delivery.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

// A workflow's deploy: the code always goes out with the run tracker's class, journals its runs when the app
// has an address they can report to, and an address worth a warning gives one. The provider is real except
// for the calls that would reach Cloudflare.

const deployed = vi.hoisted(() => ({
  bundles: [] as GeneratedBundle[],
  /** The report token each deploy was given, oldest first. */
  tokens: [] as string[],
  /** Whether the next deploys fail. */
  fails: false,
  /** Run while a deploy is out, before it settles. */
  during: null as (() => Promise<void>) | null,
}))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'verifyCredentials') return () => Promise.resolve({ valid: true })
          if (property === 'deploy') {
            return async (bundle: GeneratedBundle, config: ProviderConfig) => {
              deployed.bundles.push(bundle)
              const token = config.envVars?.['AWAITSTEP_REPORT_TOKEN']?.value
              if (token) deployed.tokens.push(token)
              await deployed.during?.()
              return deployed.fails
                ? { success: false, deploymentId: '', error: 'refused' }
                : { success: true, deploymentId: 'awaitstep-wf-1' }
            }
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const ir = {
  metadata: { name: 'test', version: 1, createdAt: '', updatedAt: '' },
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

const deploy = (app: ReturnType<typeof createTestApp>) =>
  app.request(`/api/workflows/wf-1/deploy?projectId=${TEST_PROJECT_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connectionId: 'conn-1' }),
  })

/** Whether the deployed entry tells a tracker of its runs. */
function journaled(bundle: GeneratedBundle | undefined): boolean {
  const entry = bundle?.files?.find((file) => file.path === 'awaitstep/entry.ts')
  return entry?.source.includes('awaitstepJournaledRun(') === true
}

describe('a deploy when runs can report to this app', () => {
  beforeEach(async () => {
    resetStore()
    deployed.bundles = []
    deployed.tokens = []
    deployed.fails = false
    deployed.during = null
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    const version = await mockDb.createVersion({
      id: 'v-1',
      workflowId: 'wf-1',
      ir: JSON.stringify(ir),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    await mockDb.createConnection({
      id: 'conn-1',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Production',
      credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
    })
  })

  const at = (publicUrl: string) => runReportsAt({ override: undefined, publicUrl }, 'app-secret')

  it('sends the code out with its tracker, its runs journaled, and nothing to warn of', async () => {
    const res = await deploy(createTestApp({ runReports: at('https://app.example.com') }))
    expect(res.status).toBe(200)
    expect((await res.json()).warnings).toBeUndefined()
    expect(deployed.bundles[0]?.runTracker).toBe(true)
    expect(journaled(deployed.bundles[0])).toBe(true)
  })

  it.each([
    ['an address Cloudflare can’t reach', 'http://localhost:8080', REPORTS_UNREACHABLE],
    ['a public address that is not encrypted', 'http://app.example.com', REPORTS_UNENCRYPTED],
  ])('deploys to %s all the same, and says so', async (_name, publicUrl, warning) => {
    const res = await deploy(createTestApp({ runReports: at(publicUrl) }))
    expect(res.status).toBe(200)
    expect((await res.json()).warnings).toEqual([warning])
    expect(journaled(deployed.bundles[0])).toBe(true)
  })

  // Cloudflare refuses a deploy that leaves out a Durable Object class an earlier one created: an install
  // that loses its address must still be able to deploy over a Worker that has the tracker.
  it('keeps the tracker’s class with no address at all, and journals nothing', async () => {
    const res = await deploy(createTestApp())
    expect(res.status).toBe(200)
    expect(deployed.bundles[0]?.runTracker).toBe(true)
    expect(journaled(deployed.bundles[0])).toBe(false)
    const entry = deployed.bundles[0]?.files?.find((file) => file.path === 'awaitstep/entry.ts')
    expect(entry?.source).toContain('export const AwaitstepRunTracker = ')
  })
})

describe('a deploy’s report token', () => {
  it('is the same for the same claims, in whatever order they are written', async () => {
    const claims = {
      organizationId: 'org',
      workflowId: 'wf',
      connectionId: 'conn',
      versionId: 'v',
      versionNumber: 3,
      key: 'k',
    }
    const reordered = Object.fromEntries(Object.entries(claims).reverse()) as typeof claims
    expect(await signReportToken('s', reordered)).toBe(await signReportToken('s', claims))
    expect(await signReportToken('s', { ...claims, key: 'other' })).not.toBe(
      await signReportToken('s', claims),
    )
  })
})

describe('the report key of each deploy', () => {
  const reports = runReportsAt(
    { override: undefined, publicUrl: 'https://app.example.com' },
    'app-secret',
  )
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    deployed.bundles = []
    deployed.tokens = []
    deployed.fails = false
    deployed.during = null
    app = createTestApp({ runReports: reports, runInBackground: () => {} })
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    const version = await mockDb.createVersion({
      id: 'v-1',
      workflowId: 'wf-1',
      ir: JSON.stringify(ir),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    await mockDb.createConnection({
      id: 'conn-1',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Production',
      credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
    })
  })

  let delivered = 0
  /** A run delivered as a tracker does, signed with a deploy's token; the status the app answers. */
  const deliverWith = async (token: string): Promise<number> => {
    const body = JSON.stringify(runDelivery(Date.now(), { runId: `order-${++delivered}` }))
    const headers = await signedHeaders(reportCredentials(token)!, 'run-report', body, Date.now())
    const res = await app.request('/api/run-reports', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body,
    })
    return res.status
  }

  it('is new with each deploy, and given to that deploy alone', async () => {
    expect((await deploy(app)).status).toBe(200)
    expect((await deploy(app)).status).toBe(200)
    const [first, second] = deployed.tokens
    expect(deployed.tokens).toHaveLength(2)
    expect(first).not.toBe(second)
  })

  it('is the only one taken once the deploy after is live: the deploy before reports no more', async () => {
    await deploy(app)
    expect(await deliverWith(deployed.tokens[0]!)).toBe(202)
    await deploy(app)
    const [first, second] = deployed.tokens as [string, string]
    expect(await deliverWith(first)).toBe(401)
    expect(await deliverWith(second)).toBe(202)
  })

  it('is taken beside the live deploy’s while its own deploy is still out', async () => {
    await deploy(app)
    const results: number[] = []
    deployed.during = async () => {
      const [first, second] = deployed.tokens as [string, string]
      results.push(await deliverWith(first), await deliverWith(second))
    }
    await deploy(app)
    expect(results).toEqual([202, 202])
  })

  // A workflow's first deploy there: no key before it for its reports to be read under.
  it('is taken for a first deploy while it is out, and no more when that deploy fails', async () => {
    const results: number[] = []
    deployed.fails = true
    deployed.during = async () => {
      results.push(await deliverWith(deployed.tokens[0]!))
    }
    await deploy(app)
    expect(results).toEqual([202])
    expect(await deliverWith(deployed.tokens[0]!)).toBe(401)
  })

  it('leaves the live deploy’s token working when the deploy after it fails, and a later deploy replaces it', async () => {
    await deploy(app)
    deployed.fails = true
    await deploy(app)
    const [first, failed] = deployed.tokens as [string, string]
    expect(await deliverWith(first)).toBe(202)
    // What the failed deploy uploaded, if anything, reports no more.
    expect(await deliverWith(failed)).toBe(401)
    deployed.fails = false
    await deploy(app)
    expect(await deliverWith(first)).toBe(401)
    expect(await deliverWith(deployed.tokens[2]!)).toBe(202)
  })
})
