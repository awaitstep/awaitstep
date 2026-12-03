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

  const told = {
    id: 'r-new',
    organizationId: 'org-acme',
    workflowId: 'wf-enrich',
    connectionId: 'c-seed',
    key: 'key-1',
    versionId: 'v-enrich-2',
    versionNumber: 2,
    instanceId: 'order-42',
    at: AT,
  }
  type Start = Extract<ReportedRun, { type: 'start' }>
  type End = Extract<ReportedRun, { type: 'end' }>
  const report = (more: Partial<Start> = {}): ReportedRun => ({
    ...told,
    type: 'start',
    ...more,
  })
  const end = (more: Partial<End> & Pick<End, 'status'>): ReportedRun => ({
    ...told,
    type: 'end',
    ...more,
  })
  const held = async (id = 'r-new') =>
    (await h.db.select().from(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, id)))[0] as
      Record<string, unknown> | undefined
  const total = () => h.count('workflow_runs')

  it('records a run nothing here started', async () => {
    expect(await h.adapter.recordReportedRun(report())).toEqual({
      id: 'r-new',
      status: 'running',
      endUnconfirmed: false,
    })
    expect(await held()).toMatchObject({
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      connectionId: 'c-seed',
      instanceId: 'order-42',
      trigger: 'direct',
      status: 'running',
      reported: 1,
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

  it('takes one start however often it is said', async () => {
    await h.adapter.recordReportedRun(report())
    expect(await h.adapter.recordReportedRun(report({ id: 'r-again' }))).toEqual({
      id: 'r-new',
      status: 'running',
      endUnconfirmed: false,
    })
    expect(await held('r-again')).toBeUndefined()
  })

  it('takes a start said after the end as nothing new: the end is still to be confirmed', async () => {
    await h.adapter.recordReportedRun(report())
    await h.adapter.recordReportedRun(end({ status: 'complete' }))
    expect(await h.adapter.recordReportedRun(report())).toEqual({
      id: 'r-new',
      status: 'complete',
      endUnconfirmed: true,
    })
    expect(await held()).toMatchObject({ status: 'complete', reported: 2 })
  })

  it('leaves a run that ended before it said so as it ended, with nothing to confirm', async () => {
    await h.adapter.recordReportedRun(report())
    await h.adapter.updateRunFromStatus('r-new', 'running', { status: 'terminated' })
    expect(await h.adapter.recordReportedRun(end({ status: 'complete' }))).toEqual({
      id: 'r-new',
      status: 'terminated',
      endUnconfirmed: false,
    })
    expect(await held()).toMatchObject({ status: 'terminated', reported: 1 })
  })

  const LATER = '2026-11-01T12:00:05.000Z'
  const THREW = JSON.stringify({ name: 'TypeError', message: 'no such order' })

  it.each([
    ['complete', undefined, null],
    ['errored', THREW, THREW],
  ] as const)(
    'ends a run as %s when its end says so, still to be confirmed',
    async (status, error, kept) => {
      await h.adapter.recordReportedRun(report())
      expect(await h.adapter.recordReportedRun(end({ status, error, at: LATER }))).toEqual({
        id: 'r-new',
        status,
        endUnconfirmed: true,
      })
      expect(await held()).toMatchObject({
        status,
        error: kept,
        reported: 2,
        updatedAt: LATER,
      })
    },
  )

  it('records a run it never heard the start of as it ended, to be confirmed', async () => {
    expect(await h.adapter.recordReportedRun(end({ status: 'errored', error: THREW }))).toEqual({
      id: 'r-new',
      status: 'errored',
      endUnconfirmed: true,
    })
    expect(await held()).toMatchObject({
      status: 'errored',
      error: THREW,
      reported: 2,
    })
  })

  it('leaves a run that had ended as it ended, whatever its end says after', async () => {
    await h.adapter.recordReportedRun(report())
    await h.adapter.recordReportedRun(end({ status: 'errored', error: THREW }))
    const again = end({ status: 'complete', at: LATER })
    expect(await h.adapter.recordReportedRun(again)).toEqual({
      id: 'r-new',
      status: 'errored',
      endUnconfirmed: true,
    })
    expect(await held()).toMatchObject({
      status: 'errored',
      error: THREW,
      updatedAt: AT,
      reported: 2,
    })
  })

  it('has nothing to confirm a second time, however often the end is said after', async () => {
    await h.adapter.recordReportedRun(end({ status: 'errored', error: THREW }))
    expect(await h.adapter.confirmRunEnd('r-new', 'errored')).toBe(true)
    // Said again, it is known for one whose end was confirmed: read again only so often.
    expect(
      await h.adapter.recordReportedRun(end({ status: 'errored', error: THREW, at: LATER })),
    ).toMatchObject({ endUnconfirmed: false })
    expect(await held()).toMatchObject({ reported: 1, updatedAt: AT })
    expect(await h.adapter.confirmRunEnd('r-new', 'errored')).toBe(false)
  })

  it('has nothing to confirm once its provider set it going, until it says again that it is over', async () => {
    await h.adapter.recordReportedRun(end({ status: 'errored', error: THREW }))
    await h.adapter.updateRunFromStatus('r-new', 'errored', { status: 'running' })
    expect(await held()).toMatchObject({ status: 'running', error: null, reported: 1 })
    expect(await h.adapter.confirmRunEnd('r-new', 'errored')).toBe(false)
    await h.adapter.recordReportedRun(end({ status: 'complete', at: LATER }))
    expect(await held()).toMatchObject({ status: 'complete', reported: 2 })
  })

  it('keeps the label and params of a run started here when its end says how it ended', async () => {
    await h.adapter.createRunForInstance(started)
    expect(await h.adapter.recordReportedRun(end({ status: 'complete', at: LATER }))).toEqual({
      id: 'r-ours',
      status: 'complete',
      endUnconfirmed: true,
    })
    expect(await held('r-ours')).toMatchObject({ trigger: 'dashboard', status: 'complete' })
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
    expect(await h.adapter.recordReportedRun(report())).toEqual({
      id: 'r-ours',
      status: 'running',
      endUnconfirmed: false,
    })
    expect(await held('r-ours')).toMatchObject({
      trigger: 'dashboard',
      params: '{"a":1}',
      status: 'running',
      reported: 1,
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

  it('says on its page that its end is only its own word, until that is confirmed', async () => {
    await h.adapter.recordReportedRun(end({ status: 'complete' }))
    const said = async () => [
      (await h.adapter.getRunPage('r-new', 'wf-enrich', 'org-acme', 'p-101'))?.endUnconfirmed,
      (await h.adapter.getRunStateWithSteps('r-new', 'wf-enrich'))?.endUnconfirmed,
      // No steps are saved yet: the list says so all the same.
      (await h.adapter.listRunSteps('r-new', 'wf-enrich')).endUnconfirmed,
    ]
    expect(await said()).toEqual([true, true, true])
    await h.adapter.confirmRunEnd('r-new', 'complete')
    expect(await said()).toEqual([false, false, false])
  })

  it('confirms an end with what its provider had of it, in the one statement', async () => {
    await h.adapter.recordReportedRun(end({ status: 'errored', error: THREW }))
    const said = { output: '{"sent":3}', error: '{"name":"Error"}', updatedAt: LATER }
    expect(await h.adapter.confirmRunEnd('r-new', 'errored', said)).toBe(true)
    expect(await held()).toMatchObject({ ...said, status: 'errored', reported: 1 })
  })

  it('confirms nothing for an end the run has moved on from, and saves nothing of it', async () => {
    await h.adapter.recordReportedRun(end({ status: 'complete' }))
    expect(await h.adapter.confirmRunEnd('r-new', 'errored', { error: '"late"' })).toBe(false)
    expect(await held()).toMatchObject({ status: 'complete', error: null, reported: 2 })
  })

  it.each([
    ['running', () => report()],
    ['an end it reported', () => end({ status: 'complete' })],
  ] as const)(
    'moves a run from %s to an end that waits to be confirmed, when its steps were not read',
    async (_, said) => {
      await h.adapter.recordReportedRun(said())
      const from = (await held())!.status
      const moved = { status: 'errored', error: '"x"', endUnconfirmed: true }
      expect(await h.adapter.updateRunFromStatus('r-new', from, moved)).toBe(true)
      expect(await held()).toMatchObject({ status: 'errored', reported: 2 })
      expect(await h.adapter.confirmRunEnd('r-new', 'errored')).toBe(true)
      expect(await held()).toMatchObject({ status: 'errored', reported: 1 })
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

  const limitedTo = (perMinute: number) => {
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
      perMinute,
    )
  }

  it('adds no more than its workflow’s share of runs in a minute, ended or not', async () => {
    const limited = limitedTo(2)
    const later = (seconds: number) => new Date(Date.parse(AT) + seconds * 1_000).toISOString()
    expect(await limited.record(report({ instanceId: 'i-1', id: 'r-a' }))).not.toBeNull()
    expect(
      await limited.record(report({ instanceId: 'i-2', id: 'r-b', at: later(30) })),
    ).not.toBeNull()
    await h.adapter.updateRunFromStatus('r-a', 'running', { status: 'complete' })
    expect(await limited.record(report({ instanceId: 'i-3', id: 'r-c', at: later(40) }))).toBeNull()
    // One recorded already says so still.
    expect(
      await limited.record(end({ instanceId: 'i-2', status: 'complete', at: later(40) })),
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
