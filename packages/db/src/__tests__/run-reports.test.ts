import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { eq } from 'drizzle-orm'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
} from './fixtures/workspaces-db.js'
import { RunReportsAdapter } from '../adapters/run-reports.js'
import type { ReportedRun } from '../types.js'

// A workflow says its runs started and ended. It is taken at its word only
// while its key is good and its workflow and account are its organization's.

const AT = '2026-11-01T12:00:00.000Z'
const CHECK = '2026-11-01T12:01:00.000Z'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('reported runs on %s', (dialect, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedDeployAccount(h)
    await h.adapter.getRunReportKey('wf-enrich', 'c-seed', 'key-1')
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const report = (more: Partial<ReportedRun> = {}): ReportedRun => ({
    id: 'r-new',
    organizationId: 'org-acme',
    workflowId: 'wf-enrich',
    connectionId: 'c-seed',
    key: 'key-1',
    versionId: 'v-enrich-2',
    versionNumber: 2,
    instanceId: 'order-42',
    type: 'start',
    at: AT,
    checkAt: CHECK,
    ...more,
  })
  const held = async (id = 'r-new') =>
    (await h.db.select().from(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, id)))[0] as
      Record<string, unknown> | undefined
  const total = () => h.count('workflow_runs')

  it('records a run nothing here started', async () => {
    expect(await h.adapter.recordReportedRun(report())).toEqual({ id: 'r-new', status: 'running' })
    expect(await held()).toMatchObject({
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      connectionId: 'c-seed',
      instanceId: 'order-42',
      trigger: 'direct',
      status: 'running',
      reported: 1,
      checkAt: CHECK,
      checkAttempts: 1,
      params: null,
      createdAt: AT,
    })
  })

  it('keeps a run of a version since deleted, by its number', async () => {
    await h.adapter.recordReportedRun(report({ versionId: 'v-gone' }))
    expect(await held()).toMatchObject({ versionId: null, versionNumber: 2 })
  })

  it.each([
    ['another key', { key: 'key-0' }],
    ['another organization', { organizationId: 'org-globex' }],
    ['another account', { connectionId: 'c-other' }],
    ['another workflow', { workflowId: 'wf-sync' }],
    ['a workflow that is not there', { workflowId: 'wf-none' }],
  ])('writes nothing for %s', async (_what, more) => {
    const before = await total()
    expect(await h.adapter.recordReportedRun(report(more))).toBeNull()
    expect(await total()).toBe(before)
  })

  it('takes one start however often it is said, and keeps to its waits', async () => {
    await h.adapter.recordReportedRun(report())
    const later = '2026-11-01T18:00:00.000Z'
    expect(await h.adapter.recordReportedRun(report({ id: 'r-again', checkAt: later }))).toEqual({
      id: 'r-new',
      status: 'running',
    })
    expect(await held('r-again')).toBeUndefined()
    expect((await held())!.checkAt).toBe(CHECK)
  })

  it('looks at a run at once, from the first wait, when it says it is over', async () => {
    await h.adapter.recordReportedRun(report())
    const soon = '2026-11-01T12:00:10.000Z'
    await h.adapter.recordReportedRun(report({ type: 'end', checkAt: soon }))
    expect(await held()).toMatchObject({ status: 'running', checkAt: soon, checkAttempts: 0 })
  })

  it('says once that it is over: said again, when it is looked at stays', async () => {
    await h.adapter.recordReportedRun(report())
    const soon = '2026-11-01T12:00:10.000Z'
    await h.adapter.recordReportedRun(report({ type: 'end', checkAt: soon }))
    // Looked at since, and found going still.
    await h.db
      .update(h.schema.workflowRuns)
      .set({ checkAt: CHECK, checkAttempts: 1 })
      .where(eq(h.schema.workflowRuns.id, 'r-new'))
    for (const type of ['end', 'start'] as const) {
      await h.adapter.recordReportedRun(report({ type, checkAt: '2026-11-01T12:00:20.000Z' }))
      expect(await held()).toMatchObject({ checkAt: CHECK, checkAttempts: 1, reported: 2 })
    }
    // Ended, then set going again outside: it has yet to say that it is over.
    await h.adapter.updateRunFromStatus('r-new', 'running', { status: 'errored' })
    await h.adapter.updateRunFromStatus('r-new', 'errored', { status: 'running' })
    await h.adapter.recordReportedRun(report({ type: 'end', checkAt: soon }))
    expect(await held()).toMatchObject({ checkAt: soon, checkAttempts: 0, reported: 2 })
  })

  it('never looks again at a run that ended before it said so', async () => {
    await h.adapter.recordReportedRun(report())
    await h.adapter.updateRunFromStatus('r-new', 'running', { status: 'complete' })
    expect(await h.adapter.recordReportedRun(report({ type: 'end' }))).toEqual({
      id: 'r-new',
      status: 'complete',
    })
    expect(await held()).toMatchObject({ status: 'complete', checkAt: null })
  })

  const started = {
    id: 'r-ours',
    workflowId: 'wf-enrich',
    versionId: 'v-enrich-2',
    versionNumber: 2,
    connectionId: 'c-seed',
    instanceId: 'order-42',
    deployedName: 'Lead-enrichment',
    trigger: 'dashboard' as const,
    params: '{"a":1}',
    status: 'queued',
  }

  it('marks a run started here as reported, its own label and params kept', async () => {
    await h.adapter.createRunForInstance(started)
    expect(await h.adapter.recordReportedRun(report())).toEqual({ id: 'r-ours', status: 'running' })
    expect(await held('r-ours')).toMatchObject({
      trigger: 'dashboard',
      params: '{"a":1}',
      status: 'running',
      reported: 1,
      checkAt: CHECK,
    })
  })

  it('lets the start here take over a run reported first, as one record', async () => {
    await h.adapter.recordReportedRun(report())
    expect(await h.adapter.createRunForInstance(started)).toMatchObject({
      id: 'r-new',
      trigger: 'dashboard',
      params: '{"a":1}',
      deployedName: 'Lead-enrichment',
      status: 'running',
    })
    expect(await h.adapter.createRunForInstance({ ...started, id: 'r-twice' })).toBeNull()
    expect(await h.count('workflow_runs', `instance_id = 'order-42'`)).toBe(1)
  })

  it('keeps a key across deploys, and has a new one after a takedown from that account', async () => {
    expect(await h.adapter.getRunReportKey('wf-enrich', 'c-seed', 'key-2')).toBe('key-1')
    await h.adapter.takeDownDeploymentsOnConnection(
      'wf-enrich',
      'c-seed',
      new Date().toISOString(),
      null,
    )
    expect(await h.adapter.recordReportedRun(report())).toBeNull()
    expect(await h.adapter.getRunReportKey('wf-enrich', 'c-seed', 'key-2')).toBe('key-2')
    expect(await h.adapter.recordReportedRun(report())).toBeNull()
  })

  it('keeps the key of a deploy made ready or still under way during the takedown', async () => {
    const past = '2020-01-01T00:00:00.000Z'
    await h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-seed', past, null)
    expect(await h.adapter.recordReportedRun(report())).not.toBeNull()
    const now = new Date().toISOString()
    await h.db.insert(h.schema.deployments).values({
      id: 'd-under-way',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      connectionId: 'c-seed',
      serviceName: 'x',
      status: 'uploading',
      startedAt: now,
      createdAt: now,
    })
    await h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-seed', now, null)
    expect(await h.adapter.recordReportedRun(report())).not.toBeNull()
  })

  it.each(['takedown', 'removed account'])(
    'looks at its active runs again after a %s',
    async (how) => {
      await h.adapter.recordReportedRun(report({ checkAt: '2036-01-01T00:00:00.000Z' }))
      if (how === 'takedown') {
        await h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-seed', AT, null)
      } else {
        expect(await h.adapter.deleteConnection('c-seed')).toBe(true)
        expect(await h.adapter.deleteConnection('c-seed')).toBe(false)
      }
      const run = (await held())!
      expect(run.status).toBe('running')
      expect(Date.parse(run.checkAt as string)).toBeLessThanOrEqual(Date.now())
    },
  )

  it('drops the old failure of a run that was set going again', async () => {
    await h.adapter.recordReportedRun(report())
    await h.adapter.updateRunFromStatus('r-new', 'running', { status: 'errored', error: '"x"' })
    await h.adapter.updateRunFromStatus('r-new', 'errored', { status: 'complete', output: '1' })
    expect(await held()).toMatchObject({ status: 'complete', error: null, output: '1' })
  })

  it.each([
    ['failed', false],
    ['success', true],
  ] as const)('a deploy a takedown left the key to %s: still good %s', async (status, good) => {
    const now = new Date().toISOString()
    await h.db.insert(h.schema.deployments).values({
      id: 'd-under-way',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      connectionId: 'c-seed',
      serviceName: 'x',
      status: 'uploading',
      startedAt: now,
      createdAt: now,
    })
    await h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-seed', now, null)
    await h.adapter.settleDeployment('d-under-way', { status })
    expect((await h.adapter.recordReportedRun(report())) !== null).toBe(good)
  })

  const limitedTo = (active: number, perMinute: number) => {
    const { workflowRuns, runReportKeys, workflows, workflowVersions, projects, connections } =
      h.schema
    return new RunReportsAdapter(
      h.db,
      {
        runs: workflowRuns,
        keys: runReportKeys,
        workflows,
        versions: workflowVersions,
        projects,
        connections,
      },
      dialect === 'pg' ? 'pg' : 'sqlite',
      active,
      perMinute,
    )
  }

  it('adds no run past its workflow’s limit, and still takes those recorded', async () => {
    const limited = limitedTo(2, 100)
    expect(await limited.record(report({ instanceId: 'i-1', id: 'r-a' }))).not.toBeNull()
    expect(await limited.record(report({ instanceId: 'i-2', id: 'r-b' }))).not.toBeNull()
    expect(await limited.record(report({ instanceId: 'i-3', id: 'r-c' }))).toBeNull()
    expect(await limited.record(report({ instanceId: 'i-2', type: 'end' }))).not.toBeNull()
    // The limit is the account's: another of the workflow's accounts takes up none of it.
    await h.db
      .update(h.schema.workflowRuns)
      .set({ connectionId: null })
      .where(eq(h.schema.workflowRuns.id, 'r-a'))
    expect(await limited.record(report({ instanceId: 'i-3', id: 'r-c' }))).not.toBeNull()
    await h.db.delete(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, 'r-c'))
    await h.db
      .update(h.schema.workflowRuns)
      .set({ connectionId: 'c-seed' })
      .where(eq(h.schema.workflowRuns.id, 'r-a'))
    await h.adapter.updateRunFromStatus('r-a', 'running', { status: 'complete' })
    expect(await limited.record(report({ instanceId: 'i-3', id: 'r-c' }))).not.toBeNull()
  })

  it('adds no more than its workflow’s share of runs in a minute, ended or not', async () => {
    const limited = limitedTo(100, 2)
    const later = (seconds: number) => new Date(Date.parse(AT) + seconds * 1_000).toISOString()
    expect(await limited.record(report({ instanceId: 'i-1', id: 'r-a' }))).not.toBeNull()
    expect(
      await limited.record(report({ instanceId: 'i-2', id: 'r-b', at: later(30) })),
    ).not.toBeNull()
    await h.adapter.updateRunFromStatus('r-a', 'running', { status: 'complete' })
    expect(await limited.record(report({ instanceId: 'i-3', id: 'r-c', at: later(40) }))).toBeNull()
    // One recorded already says so still.
    expect(
      await limited.record(report({ instanceId: 'i-2', type: 'end', at: later(40) })),
    ).not.toBeNull()
    // Nor does one on another of the workflow's accounts take up this one's share.
    await h.db
      .update(h.schema.workflowRuns)
      .set({ connectionId: null })
      .where(eq(h.schema.workflowRuns.id, 'r-b'))
    expect(
      await limited.record(report({ instanceId: 'i-3', id: 'r-c', at: later(40) })),
    ).not.toBeNull()
    await h.db.delete(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, 'r-c'))
    await h.db
      .update(h.schema.workflowRuns)
      .set({ connectionId: 'c-seed' })
      .where(eq(h.schema.workflowRuns.id, 'r-b'))
    // One started here takes up none of the share.
    await h.db
      .update(h.schema.workflowRuns)
      .set({ trigger: 'dashboard' })
      .where(eq(h.schema.workflowRuns.id, 'r-b'))
    expect(
      await limited.record(report({ instanceId: 'i-3', id: 'r-c', at: later(40) })),
    ).not.toBeNull()
    await h.db.delete(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, 'r-c'))
    await h.db
      .update(h.schema.workflowRuns)
      .set({ trigger: 'direct' })
      .where(eq(h.schema.workflowRuns.id, 'r-b'))
    // The first is over a minute old by now.
    expect(
      await limited.record(report({ instanceId: 'i-3', id: 'r-c', at: later(61) })),
    ).not.toBeNull()
  })

  it('takes nothing for a deleted workflow', async () => {
    await h.adapter.deleteWorkflow('wf-enrich')
    expect(await h.adapter.recordReportedRun(report())).toBeNull()
    expect(await h.count('run_report_keys')).toBe(0)
  })
})
