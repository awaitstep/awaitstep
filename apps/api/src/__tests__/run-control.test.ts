import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { signReportToken } from '../lib/run-report-token.js'
import {
  controlledAt,
  createTestApp,
  dropFromProject,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
  storedRun,
  seedReportKey,
  setStoredRunStatus,
} from './helpers.js'

// Pause, resume and terminate reach a run under the name the provider knows
// its workflow by — never the worker's, nor the workflow's name since a rename.

const controlled = vi.hoisted(() => ({
  calls: [] as Array<[string, string]>,
  gone: false,
  refused: null as Error | null,
  flushes: [] as Array<{ url: string; instanceId: string; token: string }>,
  flushFails: false,
  /** Runs while the provider is being asked. */
  meanwhile: null as (() => void) | null,
}))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'flushRun') {
            return async (request: { url: string; instanceId: string; token: string }) => {
              controlled.flushes.push(request)
              if (controlled.flushFails) throw new Error('unreachable')
              return true
            }
          }
          if (property === 'controlRun') {
            return async (action: string, input: { workflowName: string }) => {
              controlled.calls.push([action, input.workflowName])
              controlled.meanwhile?.()
              if (controlled.refused) throw controlled.refused
              if (controlled.gone) {
                const { RunGoneError } = await import('@awaitstep/codegen')
                throw new RunGoneError('workflow')
              }
            }
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const post = (app: ReturnType<typeof createTestApp>, action: string) =>
  app.request(`/api/workflows/wf-1/runs/run-1/${action}?projectId=${TEST_PROJECT_ID}`, {
    method: 'POST',
  })

describe('run control', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    controlled.calls = []
    controlled.gone = false
    controlled.refused = null
    controlled.flushes = []
    controlled.flushFails = false
    controlled.meanwhile = null
    app = createTestApp()
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    await mockDb.createConnection({
      id: 'conn-1',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Production',
      credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
    })
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'awaitstep-wf-1',
      deployedName: 'awaitstep-wf-1',
      status: 'success',
    })
  })

  it('pauses, resumes and terminates under the name the run was started under', async () => {
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      deployedName: 'awaitstep-wf-1',
      status: 'running',
    })
    await mockDb.updateWorkflow('wf-1', { name: 'Renamed since' })
    for (const action of ['pause', 'resume', 'terminate']) {
      expect((await post(app, action)).status).toBe(200)
    }
    expect(controlled.calls).toEqual([
      ['pause', 'awaitstep-wf-1'],
      ['resume', 'awaitstep-wf-1'],
      ['terminate', 'awaitstep-wf-1'],
    ])
  })

  it('falls back to its deploy’s name for a run from before runs kept the name', async () => {
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      status: 'running',
    })
    expect((await post(app, 'pause')).status).toBe(200)
    expect(controlled.calls).toEqual([['pause', 'awaitstep-wf-1']])
  })

  it('refuses, without asking the provider, a run whose deploy recorded no workflow name', async () => {
    // A dev database's deploy from before the name was recorded, and its run.
    await mockDb.createDeployment({
      id: 'dep-2',
      workflowId: 'wf-1',
      versionId: 'v-2',
      versionNumber: 2,
      connectionId: 'conn-1',
      serviceName: 'awaitstep-wf-1',
      status: 'success',
    })
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-2',
      versionNumber: 2,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      status: 'running',
    })
    const res = await post(app, 'pause')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: 'This run’s deployment has no recorded workflow name, so it can’t be found there',
    })
    expect(controlled.calls).toEqual([])
    expect(storedRun('run-1')!.status).toBe('running')
  })

  it('says a gone run can’t be paused, and records a terminate of one as asked', async () => {
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      status: 'running',
    })
    controlled.gone = true
    const paused = await post(app, 'pause')
    expect(paused.status).toBe(409)
    expect((await paused.json()).error).toBe('The workflow is no longer on the account.')
    expect((await storedRun('run-1'))!.status).toBe('running')
    expect((await post(app, 'terminate')).status).toBe(200)
    expect((await storedRun('run-1'))!.status).toBe('terminated')
  })

  // A provider that refuses the call, or can't be reached, is an answer with a reason in our words: the
  // provider's own text can name the account.
  it.each([
    [Object.assign(new Error('Could not route to /accounts/acct-9/…'), { status: 404 }), 'Cloudflare refused to pause the run (HTTP 404).'], // prettier-ignore
    [new TypeError('fetch failed'), 'Couldn’t reach Cloudflare to pause the run.'],
  ])(
    'answers 502 with the reason when the provider does not pause it, and records nothing',
    async (thrown, error) => {
      await mockDb.createRun({ id: 'run-1', workflowId: 'wf-1', versionId: 'v-1', versionNumber: 1, connectionId: 'conn-1', instanceId: 'inst-1', status: 'running' }) // prettier-ignore
      controlled.refused = thrown
      const res = await post(app, 'pause')
      expect(res.status).toBe(502)
      const body = await res.json()
      expect(body).toEqual({ error })
      expect(JSON.stringify(body)).not.toContain('acct-9')
      expect((await storedRun('run-1'))!.status).toBe('running')
      expect(controlled.flushes).toEqual([])
    },
  )

  const ended = ['complete', 'errored', 'terminated']
  const run = (status: string) =>
    mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      status,
    })

  // On a real account Cloudflare took a pause of a terminated run, and the run then read `paused` for good.
  it.each(['pause', 'resume', 'terminate'].flatMap((action) => ended.map((s) => [action, s])))(
    'refuses to %s a run that is already %s, without asking the provider, and leaves it as it was',
    async (action, status) => {
      await run(status!)
      const res = await post(app, action!)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'The run has already ended' })
      expect(storedRun('run-1')!.status).toBe(status)
      expect(controlledAt('run-1')).toBeUndefined()
      expect(controlled.calls).toEqual([])
    },
  )

  it('leaves the end of a run that ended while the provider was asked', async () => {
    await run('running')
    controlled.meanwhile = () => setStoredRunStatus('run-1', 'complete')
    const work: Promise<unknown>[] = []
    const tracked = createTestApp({ runInBackground: (p) => void work.push(p) })
    expect((await post(tracked, 'pause')).status).toBe(409)
    expect(storedRun('run-1')!.status).toBe('complete')
    expect(controlledAt('run-1')).toBeUndefined()
    expect(work).toEqual([])
  })

  it.each(['pause', 'resume', 'terminate'])(
    'refuses to %s a run on an account taken from the project, leaving it as it is',
    async (action) => {
      await mockDb.createRun({
        id: 'run-1',
        workflowId: 'wf-1',
        versionId: 'v-1',
        versionNumber: 1,
        connectionId: 'conn-1',
        instanceId: 'inst-1',
        deployedName: 'awaitstep-wf-1',
        status: 'running',
      })
      dropFromProject('conn-1')
      const res = await post(app, action)
      expect(res.status).toBe(409)
      expect((await res.json()).error).toContain('isn’t one of the project’s any more')
      expect(controlled.calls).toEqual([])
      expect(storedRun('run-1')!.status).toBe('running')
    },
  )

  it('refuses an account that isn’t the organization’s', async () => {
    await mockDb.createConnection({
      id: 'conn-other',
      organizationId: 'org-other',
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Elsewhere',
      credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
    })
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-other',
      instanceId: 'inst-1',
      status: 'running',
    })
    const other = await post(app, 'pause')
    expect(other.status).toBe(404)
    expect((await other.json()).error).toBe('Connection not found')
    expect(controlled.calls).toEqual([])
    expect(controlled.flushes).toEqual([])
    expect(controlledAt('run-1')).toBeUndefined()
  })

  it('shows a run in the documented columns, and no other workflow’s run', async () => {
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      deployedName: 'Internal',
      status: 'running',
    })
    const res = await app.request(`/api/workflows/wf-1/runs/run-1?projectId=${TEST_PROJECT_ID}`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).not.toHaveProperty('deployedName')
    expect(body).toMatchObject({ id: 'run-1', instanceId: 'inst-1', status: 'running' })
    await mockDb.createWorkflow({
      id: 'wf-2',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Another',
    })
    expect(
      (await app.request(`/api/workflows/wf-2/runs/run-1?projectId=${TEST_PROJECT_ID}`)).status,
    ).toBe(404)
  })

  it('answers a missing run, and a run with no account, without calling the provider', async () => {
    expect((await post(app, 'pause')).status).toBe(404)
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      status: 'running',
    })
    Object.assign(storedRun('run-1')!, { connectionId: null })
    const none = await post(app, 'pause')
    expect(none.status).toBe(400)
    expect((await none.json()).error).toBe('No connection')
    expect(controlled.calls).toEqual([])
  })

  describe('of a run its own tracker reports', () => {
    const reports = { url: 'https://app.example.com/api/run-reports', secret: 'app-secret' }
    const work: Promise<unknown>[] = []
    let tracked: ReturnType<typeof createTestApp>
    const run = {
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      status: 'running',
    }

    beforeEach(async () => {
      work.length = 0
      tracked = createTestApp({
        runReports: reports,
        runInBackground: (promise) => void work.push(promise),
      })
      // The workflow's newest deploy on the account answers at a URL.
      await mockDb.createDeployment({
        id: 'dep-2',
        workflowId: 'wf-1',
        versionId: 'v-2',
        versionNumber: 2,
        connectionId: 'conn-1',
        serviceName: 'awaitstep-wf-1',
        serviceUrl: 'https://awaitstep-wf-1.acme.workers.dev',
        deployedName: 'awaitstep-wf-1',
        status: 'success',
      })
      seedReportKey('wf-1', 'conn-1', 'key-1')
      await mockDb.createRun(run)
      // Its tracker has delivered it: from then on the run is its tracker's to report.
      const at = Date.now()
      await mockDb.recordRunDelivery({
        organizationId: TEST_ORG_ID,
        workflowId: 'wf-1',
        connectionId: 'conn-1',
        key: 'key-1', // prettier-ignore
        versionId: 'v-1',
        versionNumber: 1,
        id: 'run-new',
        instanceId: 'inst-1', // prettier-ignore
        at: new Date(at).toISOString(),
        generation: at,
        instanceAt: at,
        runRev: 1,
        rev: 1,
        statusAt: at,
        heardAt: at, // prettier-ignore
        status: 'running',
        endedBy: null,
        startedAt: null,
        endedAt: null,
        output: null,
        error: null, // prettier-ignore
        steps: [],
        outputsLimit: 1024 * 1024,
        detailsLimit: 4 * 1024 * 1024,
        stepsLimit: 50_000,
        namesLimit: 4_194_304, // prettier-ignore
      })
    })

    it.each([
      ['pause', 'paused'],
      ['resume', 'running'],
      ['terminate', 'terminated'],
    ])(
      'records a %s with when it was pressed, and asks the tracker to look now',
      async (action, status) => {
        const before = Date.now()
        expect((await post(tracked, action)).status).toBe(200)
        expect(storedRun('run-1')!.status).toBe(status)
        expect(controlledAt('run-1')).toBeGreaterThanOrEqual(before)

        await Promise.all(work)
        // Signed for the deploy that runs there now: the token that deploy was given, made again.
        expect(controlled.flushes).toEqual([
          {
            url: 'https://awaitstep-wf-1.acme.workers.dev',
            instanceId: 'inst-1',
            token: await signReportToken(reports.secret, {
              organizationId: TEST_ORG_ID,
              workflowId: 'wf-1',
              connectionId: 'conn-1',
              versionId: 'v-2',
              versionNumber: 2,
              key: 'key-1',
            }),
          },
        ])
      },
    )

    it('stands whether or not the tracker could be reached (a flush that fails changes nothing)', async () => {
      controlled.flushFails = true
      expect((await post(tracked, 'terminate')).status).toBe(200)
      await expect(Promise.all(work)).resolves.toBeDefined()
      expect(storedRun('run-1')!.status).toBe('terminated')
    })

    it('asks no tracker when the deploy answers nowhere it can be called', async () => {
      await mockDb.createDeployment({
        id: 'dep-3',
        workflowId: 'wf-1',
        versionId: 'v-3',
        versionNumber: 3,
        connectionId: 'conn-1',
        serviceName: 'awaitstep-wf-1',
        deployedName: 'awaitstep-wf-1',
        status: 'success',
      })
      expect((await post(tracked, 'pause')).status).toBe(200)
      await Promise.all(work)
      expect(controlled.flushes).toEqual([])
      expect(controlledAt('run-1')).toBeDefined()
    })

    it('still says a run gone from the provider can’t be paused', async () => {
      controlled.gone = true
      expect((await post(tracked, 'pause')).status).toBe(409)
      expect(storedRun('run-1')!.status).toBe('running')
      expect(controlledAt('run-1')).toBeUndefined()
    })
  })

  it('controls a run no tracker has delivered yet the same way: status, when pressed, and a flush', async () => {
    const work: Promise<unknown>[] = []
    const fresh = createTestApp({
      runReports: { url: 'https://app.example.com/api/run-reports', secret: 'app-secret' },
      runInBackground: (promise) => void work.push(promise),
    })
    await mockDb.createDeployment({
      id: 'dep-2',
      workflowId: 'wf-1',
      versionId: 'v-2',
      versionNumber: 2,
      connectionId: 'conn-1',
      serviceName: 'awaitstep-wf-1',
      serviceUrl: 'https://awaitstep-wf-1.acme.workers.dev',
      deployedName: 'awaitstep-wf-1',
      status: 'success',
    })
    seedReportKey('wf-1', 'conn-1', 'key-1')
    await mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-1',
      status: 'queued',
    })
    const before = Date.now()
    expect((await post(fresh, 'terminate')).status).toBe(200)
    await Promise.all(work)
    expect(controlled.calls).toEqual([['terminate', 'awaitstep-wf-1']])
    expect(storedRun('run-1')!.status).toBe('terminated')
    expect(controlledAt('run-1')).toBeGreaterThanOrEqual(before)
    expect(controlled.flushes).toEqual([
      expect.objectContaining({
        url: 'https://awaitstep-wf-1.acme.workers.dev',
        instanceId: 'inst-1',
      }),
    ])
  })
})
