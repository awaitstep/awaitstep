import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every test opens its own Postgres; under a parallel run that can pass vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { asc, eq } from 'drizzle-orm'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
} from './fixtures/workspaces-db.js'
import { RunDeliveriesAdapter } from '../adapters/run-deliveries.js'
import type { CallReportRecord, RunDeliveryRecord, RunDeliveryStep } from '../types.js'

// A run's own tracker delivers the run and its steps, again and again until it is told they were taken.
// Whatever order the deliveries land in, the newest word stands, and only a deploy's own key writes.

const AT = '2026-11-01T12:00:00.000Z'
const LATER = '2026-11-01T12:00:09.000Z'
const T = Date.parse(AT)

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('delivered runs on %s', (dialect, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedDeployAccount(h)
    await giveKey('key-1')
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const step = (
    name: string,
    rev: number,
    more: Partial<RunDeliveryStep> = {},
  ): RunDeliveryStep => ({
    id: `s-${name}-${rev}`,
    nodeId: null,
    stepName: name,
    kind: 'do',
    stepIndex: 1,
    status: 'complete',
    attemptCount: 1,
    error: null,
    startedAt: '2026-11-01T11:59:50.000Z',
    endedAt: '2026-11-01T11:59:51.000Z',
    waitUntil: null,
    output: null,
    outputTruncated: false,
    attempts: null,
    rev,
    ...more,
  })
  const delivery = (more: Partial<RunDeliveryRecord> = {}): RunDeliveryRecord => ({
    organizationId: 'org-acme',
    workflowId: 'wf-enrich',
    connectionId: 'c-seed',
    key: 'key-1',
    versionId: 'v-enrich-2',
    versionNumber: 2,
    id: 'r-new',
    instanceId: 'order-42',
    at: AT,
    generation: T - 5000,
    instanceAt: T - 6000,
    runRev: 1,
    rev: 1,
    statusAt: T - 5000,
    heardAt: T - 5000,
    status: 'running',
    endedBy: null,
    startedAt: '2026-11-01T11:59:55.000Z',
    endedAt: null,
    output: null,
    error: null,
    steps: [],
    outputsLimit: 1024 * 1024,
    detailsLimit: 4 * 1024 * 1024,
    stepsLimit: 50_000,
    namesLimit: 4_194_304, // prettier-ignore
    ...more,
  })
  /** The key of the deploy that is live there, as that deploy's going live left it. */
  const giveKey = (key: string) =>
    h.db
      .insert(h.schema.runReportKeys)
      .values({ workflowId: 'wf-enrich', connectionId: 'c-seed', key, createdAt: AT })
  const take = (more: Partial<RunDeliveryRecord> = {}) =>
    h.adapter.recordRunDelivery(delivery(more))
  const runOf = async (instanceId = 'order-42') =>
    (
      await h.db
        .select()
        .from(h.schema.workflowRuns)
        .where(eq(h.schema.workflowRuns.instanceId, instanceId))
    )[0] as Record<string, unknown> | undefined
  const stepsOf = async (runId: string) =>
    (await h.db
      .select()
      .from(h.schema.workflowRunSteps)
      .where(eq(h.schema.workflowRunSteps.runId, runId))
      .orderBy(asc(h.schema.workflowRunSteps.stepName))) as Record<string, unknown>[]
  const SAID = ['stepsSaid', 'stepNamesSaid', 'stepOutputsSaid', 'stepDetailsSaid'] as const
  /** The run and its steps as they are kept. What its deliveries have carried in all is a count of deliveries, not of the run. */
  const everything = async () => {
    const run = await runOf()
    const kept = run && Object.fromEntries(Object.entries(run).filter(([key]) => !SAID.includes(key as (typeof SAID)[number]))) // prettier-ignore
    return JSON.stringify([kept, run ? await stepsOf(run.id as string) : []])
  }
  const saidOf = async () => {
    const run = (await runOf())!
    return SAID.map((key) => run[key])
  }
  const setSaid = (value: number | null) =>
    h.db
      .update(h.schema.workflowRuns)
      .set({
        stepsSaid: value,
        stepNamesSaid: value,
        stepOutputsSaid: value,
        stepDetailsSaid: value,
      }) // prettier-ignore
      .where(eq(h.schema.workflowRuns.instanceId, 'order-42'))
  const names = async () => (await stepsOf('r-new')).map((kept) => kept.stepName)

  it('adds a run the app has not heard of, with its steps', async () => {
    const taken = await take({
      status: 'waiting',
      steps: [
        step('fetch', 1, { output: '{"n":1}', attempts: '[{"n":1}]' }),
        step('nap', 2, { kind: 'sleep', status: 'waiting', endedAt: null, waitUntil: '2026-11-01T12:10:00.000Z' }), // prettier-ignore
      ],
    })
    expect(taken).toEqual({ taken: true, runId: 'r-new', becameErrored: false })
    expect(await runOf()).toMatchObject({
      id: 'r-new',
      workflowId: 'wf-enrich',
      connectionId: 'c-seed',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      trigger: 'direct',
      status: 'waiting',
      generation: T - 5000,
      instanceAt: T - 6000,
      runRev: 1,
      statusAt: T - 5000,
      heardAt: T - 5000,
      startedAt: '2026-11-01T11:59:55.000Z',
      endedAt: null,
    })
    expect(await stepsOf('r-new')).toMatchObject([
      { stepName: 'fetch', kind: 'do', status: 'complete', output: '{"n":1}', attempts: '[{"n":1}]', rev: 1 }, // prettier-ignore
      { stepName: 'nap', kind: 'sleep', status: 'waiting', waitUntil: '2026-11-01T12:10:00.000Z', rev: 2 }, // prettier-ignore
    ])
  })

  it('changes nothing when the same delivery lands again', async () => {
    const same = { runRev: 3, status: 'errored', error: '{"name":"E","message":"m"}', steps: [step('fetch', 2, { output: '1' })] } // prettier-ignore
    expect(await take(same)).toMatchObject({ becameErrored: true })
    const before = await everything()
    expect(await take({ ...same, id: 'r-other', at: LATER })).toMatchObject({ taken: true, runId: 'r-new', becameErrored: false }) // prettier-ignore
    expect(await everything()).toBe(before)
  })

  it('keeps what is newer when an older state of the run or of a step lands after it', async () => {
    await take({ runRev: 5, status: 'complete', endedBy: 'workflow', endedAt: AT, output: '"done"', steps: [step('fetch', 4, { output: '2', attemptCount: 2 })] }) // prettier-ignore
    const before = await everything()
    await take({ at: LATER, runRev: 2, status: 'running', steps: [step('fetch', 1, { status: 'running', endedAt: null })] }) // prettier-ignore
    expect(await everything()).toBe(before)
  })

  it('ends in the same rows whichever part of a run lands first', async () => {
    const first = { runRev: 4, status: 'complete', endedBy: 'workflow' as const, endedAt: AT, output: '"out"', steps: [step('a', 2, { output: '1' })] } // prettier-ignore
    const second = { runRev: 4, status: 'complete', endedBy: 'workflow' as const, endedAt: AT, output: null, steps: [step('b', 3, { output: '2' })] } // prettier-ignore
    await take(first)
    await take(second)
    const inOrder = await everything()
    await h.db.delete(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, 'r-new'))
    await take(second)
    await take(first)
    expect(await everything()).toBe(inOrder)
    expect(await runOf()).toMatchObject({ output: '"out"', status: 'complete' })
  })

  it("keeps a step's output when its end is delivered again without it, in either order", async () => {
    const ended = step('fetch', 2, { output: '{"big":true}', outputTruncated: true })
    const again = step('fetch', 5, { output: null })
    await take({ steps: [ended] })
    await take({ steps: [again] })
    expect((await stepsOf('r-new'))[0]).toMatchObject({ output: '{"big":true}', outputTruncated: 1, rev: 5 }) // prettier-ignore
    await h.db.delete(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, 'r-new'))
    await take({ steps: [again] })
    await take({ steps: [ended] })
    expect((await stepsOf('r-new'))[0]).toMatchObject({ output: '{"big":true}', outputTruncated: 1, rev: 5 }) // prettier-ignore
    // Another end of the step (it ran again) has its own output, or none.
    await take({ steps: [step('fetch', 7, { endedAt: '2026-11-01T11:59:59.000Z', output: null })] })
    expect((await stepsOf('r-new'))[0]).toMatchObject({ output: null, outputTruncated: 0, rev: 7 })
  })

  it.each([
    ['a key that was taken back', { key: 'key-0' }, 'key'],
    ["another organization's claim", { organizationId: 'org-other' }, 'key'],
    // Neither exists: no delivery under such a key is ever taken, which is said apart.
    ['an account that is gone', { connectionId: 'c-none' }, 'gone'],
    ['a workflow that is gone', { workflowId: 'wf-none' }, 'gone'],
  ] as const)('writes nothing for %s', async (_what, claim, why) => {
    await take({ steps: [step('fetch', 1)] })
    const before = await everything()
    expect(await take({ ...claim, at: LATER, runRev: 9, status: 'complete', steps: [step('fetch', 9), step('more', 9)] })).toEqual({ taken: false, why }) // prettier-ignore
    expect(await everything()).toBe(before)
    expect(await h.count('workflow_runs', "instance_id = 'order-42'")).toBe(1)
  })

  it('adds no more runs in a minute than its workflow may, and goes on taking those it has', async () => {
    const { workflowRuns, workflowRunSteps, runReportKeys, workflows, workflowVersions, projects, connections, deployments } = h.schema // prettier-ignore
    const capped = new RunDeliveriesAdapter(
      h.db,
      { runs: workflowRuns, steps: workflowRunSteps, keys: runReportKeys, workflows, versions: workflowVersions, projects, connections, deployments }, // prettier-ignore
      dialect === 'pg' ? 'pg' : 'sqlite',
      2,
    )
    expect(await capped.record(delivery({ id: 'r-cap-1', instanceId: 'i-1' }))).toMatchObject({ taken: true }) // prettier-ignore
    expect(await capped.record(delivery({ id: 'r-cap-2', instanceId: 'i-2' }))).toMatchObject({ taken: true }) // prettier-ignore
    expect(await capped.record(delivery({ id: 'r-cap-3', instanceId: 'i-3', steps: [step('fetch', 1)] }))).toEqual({ taken: false, why: 'cap' }) // prettier-ignore
    expect(await runOf('i-3')).toBeUndefined()
    expect(await h.count('workflow_run_steps')).toBe(0)
    expect(await capped.record(delivery({ instanceId: 'i-1', runRev: 2, status: 'complete' }))).toMatchObject({ taken: true, runId: 'r-cap-1' }) // prettier-ignore
    expect(await runOf('i-1')).toMatchObject({ status: 'complete' })
  })

  it('takes over a run the app started itself, and keeps how it was started', async () => {
    await h.adapter.createRun({ id: 'r-api', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: 'order-42', status: 'queued', trigger: 'api', params: '{"a":1}' }) // prettier-ignore
    expect(await take({ steps: [step('fetch', 1)] })).toMatchObject({ taken: true, runId: 'r-api' })
    expect(await runOf()).toMatchObject({ id: 'r-api', trigger: 'api', params: '{"a":1}', status: 'running', generation: T - 5000 }) // prettier-ignore
    expect(await stepsOf('r-api')).toHaveLength(1)
  })

  it('starts the record over for another instance under the same id', async () => {
    await take({ runRev: 9, status: 'complete', endedBy: 'workflow', endedAt: AT, output: '"old"', steps: [step('old', 8)] }) // prettier-ignore
    await take({ at: LATER, generation: T + 1000, instanceAt: T + 900, runRev: 1, status: 'running', startedAt: LATER, steps: [step('fresh', 1)] }) // prettier-ignore
    expect(await runOf()).toMatchObject({ id: 'r-new', status: 'running', output: null, endedAt: null, endedBy: null, runRev: 1, generation: T + 1000, instanceAt: T + 900 }) // prettier-ignore
    expect((await stepsOf('r-new')).map((s) => s.stepName)).toEqual(['fresh'])
    // The tracker of the run before, still sending: taken, and nothing of it kept.
    const before = await everything()
    expect(await take({ at: LATER, runRev: 12, status: 'errored', steps: [step('old', 11)] })).toEqual({ taken: true, runId: 'r-new', becameErrored: false }) // prettier-ignore
    expect(await everything()).toBe(before)
  })

  it('keeps the steps of the same instance when a new tracker takes it up', async () => {
    await take({ runRev: 9, status: 'complete', endedBy: 'workflow', endedAt: AT, steps: [step('fetch', 8, { output: '1' })] }) // prettier-ignore
    await take({ at: LATER, generation: T + 1000, runRev: 1, status: 'running', steps: [step('fetch', 1, { status: 'running', endedAt: null }), step('next', 2)] }) // prettier-ignore
    expect(await runOf()).toMatchObject({ status: 'running', runRev: 1, generation: T + 1000 })
    expect(await stepsOf('r-new')).toMatchObject([
      { stepName: 'fetch', status: 'running', rev: 1 },
      { stepName: 'next', rev: 2 },
    ])
  })

  it('does not let a status from before a button was pressed undo the press', async () => {
    await take({ status: 'running' })
    await h.db.update(h.schema.workflowRuns).set({ status: 'paused', controlAt: T }).where(eq(h.schema.workflowRuns.id, 'r-new')) // prettier-ignore
    await take({ at: LATER, runRev: 2, status: 'waiting', statusAt: T - 1 })
    expect(await runOf()).toMatchObject({ status: 'paused', runRev: 1 })
    // What the press did, said by the tracker a moment before by its own clock, is taken.
    await take({ at: LATER, runRev: 3, status: 'paused', statusAt: T - 1 })
    expect(await runOf()).toMatchObject({ status: 'paused', runRev: 3, statusAt: T - 1 })
    // A status from after the press is taken, once the platform has had its few seconds to take the press.
    await take({ at: LATER, runRev: 4, status: 'running', statusAt: T + 5000 })
    expect(await runOf()).toMatchObject({ status: 'running', runRev: 4 })
  })

  it('keeps when a run was paused while the tracker only says it still is', async () => {
    await take({ status: 'running' })
    await h.adapter.recordRunControl('r-new', 'paused', T + 2000)
    const pausedAt = new Date(T + 2000).toISOString()
    await take({ at: LATER, runRev: 2, status: 'paused', statusAt: T + 6000 })
    expect(await runOf()).toMatchObject({ status: 'paused', runRev: 2, updatedAt: pausedAt })
    await take({ at: LATER, runRev: 3, status: 'running', statusAt: T + 8000 })
    expect(await runOf()).toMatchObject({ status: 'running', updatedAt: LATER })
  })

  it.each([
    ['when it ended, however late that is told', T + 2000, T + 2000],
    ['its start, when its own clock says it ended before that', T - 2000, T],
    ['when it was told, when its own clock is ahead', T + 86_400_000, Date.parse(LATER)],
  ])('stamps a run that ended with %s', async (_, ended, stamped) => {
    await take({ status: 'running' })
    const end = { at: LATER, runRev: 2, status: 'complete', endedAt: new Date(ended).toISOString() }
    await take(end)
    expect(await runOf()).toMatchObject({
      createdAt: AT,
      updatedAt: new Date(stamped).toISOString(),
    })
    // The part of the same end that brings its output says the same.
    await take({ ...end, rev: 2, output: '"done"' })
    expect(await runOf()).toMatchObject({ output: '"done"', updatedAt: new Date(stamped).toISOString() }) // prettier-ignore
  })

  // On a real account Cloudflare still answered "paused" 170 ms after it took a resume: the page went from
  // running back to paused for two seconds.
  it('does not take a "paused" the platform still gave just after a press set the run going', async () => {
    await take({ status: 'paused' })
    await h.db.update(h.schema.workflowRuns).set({ status: 'running', controlAt: T }).where(eq(h.schema.workflowRuns.id, 'r-new')) // prettier-ignore
    await take({ at: LATER, runRev: 2, status: 'paused', statusAt: T + 170 })
    expect(await runOf()).toMatchObject({ status: 'running', runRev: 1 })
    // The run's own code, going again, is taken; a "paused" inside the same few seconds still is not.
    await take({ at: LATER, runRev: 3, status: 'waiting', statusAt: T + 1900 })
    await take({ at: LATER, runRev: 4, status: 'paused', statusAt: T + 2100 })
    expect(await runOf()).toMatchObject({ status: 'waiting', runRev: 3 })
    // Still paused when asked after that: it is.
    await take({ at: LATER, runRev: 5, status: 'paused', statusAt: T + 5000 })
    expect(await runOf()).toMatchObject({ status: 'paused', runRev: 5 })
  })

  // The other way round: a "running" still given just after a pause was taken, and the run's real "paused"
  // a second later then refused because the stored status was no longer the press's.
  it('does not take a "running" the platform still gave just after a press paused the run', async () => {
    await take({ status: 'running' })
    await h.db.update(h.schema.workflowRuns).set({ status: 'paused', controlAt: T }).where(eq(h.schema.workflowRuns.id, 'r-new')) // prettier-ignore
    await take({ at: LATER, runRev: 2, status: 'running', statusAt: T + 300 })
    expect(await runOf()).toMatchObject({ status: 'paused', runRev: 1 })
    await take({ at: LATER, runRev: 3, status: 'paused', statusAt: T + 1500 })
    expect(await runOf()).toMatchObject({ status: 'paused', runRev: 3 })
    // Going again when asked after that (resumed from the platform's side): it is.
    await take({ at: LATER, runRev: 4, status: 'waiting', statusAt: T + 5000 })
    expect(await runOf()).toMatchObject({ status: 'waiting', runRev: 4 })
  })

  // The app's clock and the tracker's differ, and a tracker gives an end once: refused, it would never come again.
  it('takes an end the tracker gives, whatever the clocks say of a button pressed since', async () => {
    await take({ status: 'running' })
    await h.db.update(h.schema.workflowRuns).set({ status: 'running', controlAt: T }).where(eq(h.schema.workflowRuns.id, 'r-new')) // prettier-ignore
    await take({ at: LATER, runRev: 2, status: 'complete', statusAt: T - 200, endedBy: 'workflow', endedAt: LATER, output: '"done"' }) // prettier-ignore
    expect(await runOf()).toMatchObject({ status: 'complete', output: '"done"', endedAt: LATER, runRev: 2 }) // prettier-ignore
  })

  it('gives another instance under the same id its own version and start, and none of the earlier one’s input', async () => {
    await h.adapter.createRun({ id: 'r-api', workflowId: 'wf-enrich', versionId: 'v-enrich-1', versionNumber: 1, connectionId: 'c-seed', instanceId: 'order-42', status: 'queued', trigger: 'api', params: '{"a":1}', contentType: 'text/plain' }) // prettier-ignore
    // Its own tracker's first word: the same run, as it was started.
    await take({ runRev: 9, status: 'complete', endedBy: 'workflow', endedAt: AT })
    expect(await runOf()).toMatchObject({ id: 'r-api', versionId: 'v-enrich-1', versionNumber: 1, trigger: 'api', params: '{"a":1}', contentType: 'text/plain' }) // prettier-ignore
    const began = (await runOf())!.createdAt
    // The same instance under a new tracker: still that run.
    await take({ at: LATER, generation: T + 500, runRev: 1, status: 'complete', endedBy: 'workflow', endedAt: AT }) // prettier-ignore
    expect(await runOf()).toMatchObject({ versionNumber: 1, params: '{"a":1}', createdAt: began })
    // Another instance: another run, of the version that is deployed now.
    await take({ at: LATER, generation: T + 1000, instanceAt: T + 900, runRev: 1, status: 'running', startedAt: LATER }) // prettier-ignore
    const run = (await runOf())!
    expect(run).toMatchObject({ id: 'r-api', versionId: 'v-enrich-2', versionNumber: 2, trigger: 'direct', params: null, contentType: null }) // prettier-ignore
    expect(new Date(run.createdAt as string).toISOString()).toBe(LATER)
  })

  it('takes a delivery of hundreds of steps as one, in order', async () => {
    const many = Array.from({ length: 300 }, (_, i) => step(`s${String(i).padStart(3, '0')}`, i + 1, { output: String(i) })) // prettier-ignore
    expect(await take({ runRev: 301, steps: many })).toMatchObject({ taken: true })
    const stored = await stepsOf('r-new')
    expect(stored).toHaveLength(300)
    expect(stored[299]).toMatchObject({ stepName: 's299', rev: 300, output: '299', stepIndex: 1, attemptCount: 1 }) // prettier-ignore
  })

  it('stores text no database keeps as it is with the unstorable parts replaced', async () => {
    await take({
      steps: [step('a\u0000b\ud83d', 1, { output: '"x\ud83d', error: '{"m":"\udc00"}' })],
    })
    expect((await stepsOf('r-new'))[0]).toMatchObject({ stepName: 'a�b�', output: '"x�', error: '{"m":"�"}' }) // prettier-ignore
  })

  it('says once that a run became errored', async () => {
    await take({ status: 'running' })
    const failed = { at: LATER, runRev: 2, status: 'errored', endedBy: 'workflow' as const, endedAt: LATER, error: '{"name":"E","message":"m"}' } // prettier-ignore
    expect(await take(failed)).toMatchObject({ becameErrored: true })
    expect(await take(failed)).toMatchObject({ becameErrored: false })
    expect(await take({ ...failed, runRev: 3 })).toMatchObject({ becameErrored: false })
    expect(await runOf()).toMatchObject({ status: 'errored', error: '{"name":"E","message":"m"}', endedBy: 'workflow' }) // prettier-ignore
  })

  it('advances when the tracker was last heard from without touching the run', async () => {
    await take({ runRev: 2 })
    const before = (await runOf())!
    await take({ at: LATER, runRev: 2, heardAt: T + 60_000 })
    expect(await runOf()).toEqual({ ...before, heardAt: T + 60_000 })
  })

  // The stream sends a run's steps again only when this has moved: it must move with every delivery that
  // brings something, also one that says nothing new of the run itself or of when it was last heard from.
  it('moves the revision a run’s steps are at with each delivery, never back, and from the start for a later tracker', async () => {
    const at = async () => (await h.adapter.getRunStateWithSteps('r-new', 'wf-enrich'))?.stepsAt
    const sentSince = async (seen: { generation: number; rev: number }) =>
      (await h.adapter.getRunStateWithSteps('r-new', 'wf-enrich', seen))?.steps
    await take({ rev: 3 })
    const first = (await at())!
    expect(first).toEqual({ generation: T - 5000, rev: 3 })
    expect(await sentSince(first)).toBeNull()
    // Steps only, the run's own revision and the last-heard time as before.
    await take({ at: LATER, rev: 5, steps: [step('late', 5)] })
    expect(await at()).toEqual({ generation: T - 5000, rev: 5 })
    expect((await sentSince(first))?.map((s) => s.stepName)).toEqual(['late'])
    // An earlier delivery landing late moves nothing back.
    await take({ at: LATER, rev: 4 })
    expect(await at()).toEqual({ generation: T - 5000, rev: 5 })
    // A later tracker of the same run counts from the start: the same number is another state.
    await take({ at: LATER, generation: T, instanceAt: T - 6000, rev: 5 })
    const later = (await at())!
    expect(later).toEqual({ generation: T, rev: 5 })
    // A reader at the same number of the tracker before is sent the steps again.
    expect(await sentSince({ generation: T - 5000, rev: 5 })).not.toBeNull()
    expect(await sentSince(later)).toBeNull()
  })

  it("cuts step outputs past the room a run's outputs have left, and flags them", async () => {
    await take({ outputsLimit: 10, steps: [step('a', 1, { output: '"123456"' })] })
    await take({ outputsLimit: 10, runRev: 2, steps: [step('b', 2, { output: '"abcdef"' }), step('c', 3, { output: '1' })] }) // prettier-ignore
    expect(await stepsOf('r-new')).toMatchObject([
      { stepName: 'a', output: '"123456"', outputTruncated: 0 },
      { stepName: 'b', output: '"a', outputTruncated: 1 },
      { stepName: 'c', output: '', outputTruncated: 1 },
    ])
  })

  // What a run keeps is bounded whatever its tracker sends: a delivery is its tenant's own word.
  it('adds no step past the number a run may keep, and goes on moving those it has', async () => {
    await take({ stepsLimit: 4, steps: [step('a', 1), step('b', 2, { status: 'running', endedAt: null })] }) // prettier-ignore
    // A row counts by its place in its delivery: the third of this one would be the run's fifth.
    await take({ stepsLimit: 4, runRev: 2, steps: [step('b', 3), step('c', 4), step('d', 5)] })
    expect(await stepsOf('r-new')).toMatchObject([
      { stepName: 'a', rev: 1 },
      { stepName: 'b', rev: 3, status: 'complete' },
      { stepName: 'c', rev: 4 },
    ])
    await take({ stepsLimit: 4, runRev: 3, steps: [step('e', 6)] })
    await take({ stepsLimit: 4, runRev: 4, steps: [step('f', 7), step('c', 8, { status: 'errored' })] }) // prettier-ignore
    expect((await stepsOf('r-new')).map((s) => [s.stepName, s.status])).toEqual([['a', 'complete'], ['b', 'complete'], ['c', 'errored'], ['e', 'complete']]) // prettier-ignore
  })

  // A name is a step's identity: it is kept whole or the step is not added, so names are bounded too.
  it('adds no step whose name is past the room a run has for names, and goes on moving those it has', async () => {
    const long = 'n'.repeat(6)
    await take({ namesLimit: 10, steps: [step('abc', 1), step(long, 2, { status: 'running', endedAt: null })] }) // prettier-ignore
    // A row counts by the names up to it in its delivery, as if every row before it were new.
    await take({ namesLimit: 10, runRev: 2, steps: [step(long, 3), step('c', 4), step('de', 5)] })
    expect((await stepsOf('r-new')).map((s) => [s.stepName, s.rev])).toEqual([['abc', 1], [long, 3]]) // prettier-ignore
    await take({ namesLimit: 10, runRev: 3, steps: [step('c', 6), step('de', 7), step('abc', 8, { status: 'errored' })] }) // prettier-ignore
    expect((await stepsOf('r-new')).map((s) => [s.stepName, s.status])).toEqual([['abc', 'errored'], ['c', 'complete'], [long, 'complete']]) // prettier-ignore
  })

  it('keeps no error or tries of a step past the room a run has for them', async () => {
    const error = '{"name":"E","message":"12345"}'
    await take({ detailsLimit: 70, steps: [step('a', 1, { status: 'errored', error, attempts: '[{"number":1}]' })] }) // prettier-ignore
    await take({ detailsLimit: 70, runRev: 2, steps: [step('b', 2, { status: 'errored', error, attempts: '[{"number":1}]' }), step('c', 3, { status: 'errored', error })] }) // prettier-ignore
    expect(await stepsOf('r-new')).toMatchObject([
      { stepName: 'a', status: 'errored', error, attempts: '[{"number":1}]' },
      { stepName: 'b', status: 'errored', error: null, attempts: null },
      { stepName: 'c', status: 'errored', error: null, attempts: null },
    ])
  })

  it('replaces a run only for an instance the platform created later than the one stored', async () => {
    await take({ runRev: 9, status: 'complete', endedBy: 'workflow', endedAt: AT, steps: [step('old', 8)] }) // prettier-ignore
    // A later tracker that does not know the instance yet: its word is taken, the run is not replaced.
    await take({ at: LATER, generation: T + 1000, instanceAt: 0, runRev: 1, status: 'queued' })
    expect(await runOf()).toMatchObject({ status: 'queued', generation: T + 1000, instanceAt: T - 6000, versionNumber: 2 }) // prettier-ignore
    expect(await stepsOf('r-new')).toMatchObject([{ stepName: 'old', rev: 0 }])
    // Nor for an instance from before the one stored, whatever generation says so.
    await take({ at: LATER, generation: T + 2000, instanceAt: T - 9000, runRev: 1, status: 'running' }) // prettier-ignore
    expect(await runOf()).toMatchObject({ generation: T + 2000, instanceAt: T - 9000 })
    expect((await stepsOf('r-new')).map((s) => s.stepName)).toEqual(['old'])
  })

  it('replaces a run when its tracker learns it is of a later instance', async () => {
    await take({ runRev: 9, status: 'complete', endedBy: 'workflow', endedAt: AT, steps: [step('old', 8)] }) // prettier-ignore
    await take({ at: LATER, generation: T + 1000, instanceAt: 0, runRev: 1, status: 'queued' })
    await take({ at: LATER, generation: T + 1000, instanceAt: T + 900, runRev: 2, status: 'running', steps: [step('fresh', 2)] }) // prettier-ignore
    expect(await runOf()).toMatchObject({ status: 'running', instanceAt: T + 900 })
    expect((await stepsOf('r-new')).map((s) => s.stepName)).toEqual(['fresh'])
    // The same delivery again changes nothing more.
    const before = await everything()
    await take({ at: LATER, generation: T + 1000, instanceAt: T + 900, runRev: 2, status: 'running', steps: [step('fresh', 2)] }) // prettier-ignore
    expect(await everything()).toBe(before)
  })

  // Each deploy has a key of its own (its id), so what an earlier deploy was given, and whoever read it there,
  // stops reporting when the next one is live, and a deploy that never goes live reports nothing.
  describe('a deploy’s own key', () => {
    const start = (id: string, more: { workflowId?: string; reports?: boolean } = {}) =>
      h.adapter.startDeployment(
        { id, workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', reports: true, ...more }, // prettier-ignore
        '2020-01-01T00:00:00.000Z',
      )
    const goLive = (id: string) =>
      h.adapter.settleDeployment(id, { status: 'success', serviceName: 'x', reports: true })
    const refused = { taken: false, why: 'key' }

    it('is good while its deploy is on its way, and the only one once the deploy is live', async () => {
      // Before the deploy has started nobody has been given it.
      expect(await take({ key: 'd-new' })).toEqual(refused)
      await start('d-new')
      // The code that is live still reports, and so does the new code before its deploy is settled.
      expect(await take()).toMatchObject({ taken: true })
      expect(await take({ key: 'd-new', runRev: 2 })).toMatchObject({ taken: true })
      await goLive('d-new')
      const before = await everything()
      expect(await take({ key: 'key-1', runRev: 3, status: 'errored' })).toEqual(refused)
      expect(await everything()).toBe(before)
      expect(await take({ key: 'd-new', runRev: 3 })).toMatchObject({ taken: true })
      // What signs a flush for the code that is live now.
      expect((await h.adapter.getRunControl('r-new', 'wf-enrich', 'org-acme'))?.reportKey).toBe('d-new') // prettier-ignore
    })

    it.each(['failed', 'cancelled'] as const)(
      'stops with a deploy that ends %s, and leaves the live deploy its key',
      async (status) => {
        await start('d-gone')
        expect(await take({ key: 'd-gone' })).toMatchObject({ taken: true })
        await h.adapter.settleDeployment('d-gone', { status, serviceName: '', error: 'no' })
        expect(await take({ key: 'd-gone', runRev: 2 })).toEqual(refused)
        expect(await take({ runRev: 2 })).toMatchObject({ taken: true })
      },
    )

    // A row left on its way by a server that stopped: its upload may be out there with its token.
    it('is good no more for a deploy left on its way longer than a deploy takes', async () => {
      const began = new Date(Date.now() - 16 * 60_000).toISOString()
      await h.db.insert(h.schema.deployments).values({ id: 'd-left', workflowId: 'wf-enrich', versionId: 'v-enrich-2', connectionId: 'c-seed', serviceName: 'x', status: 'uploading', startedAt: began, createdAt: began }) // prettier-ignore
      expect(await take({ key: 'd-left' })).toEqual(refused)
      expect(await take()).toMatchObject({ taken: true })
    })

    it('is not good for another workflow than its deploy’s', async () => {
      await start('d-other', { workflowId: 'wf-sync' })
      expect(await take({ key: 'd-other' })).toEqual(refused)
    })

    // A workflow never deployed with a key there (or taken down since) has none for a first deploy's
    // reports to be read under.
    it('is the workflow’s first key from the start of its deploy, and gone if that deploy fails', async () => {
      await h.db.delete(h.schema.runReportKeys)
      await start('d-first')
      expect(await take({ key: 'd-first' })).toMatchObject({ taken: true })
      // The seeded deploys there are live and report nothing: they keep no failed deploy's key good.
      await h.adapter.settleDeployment('d-first', { status: 'failed', serviceName: '', error: 'no' }) // prettier-ignore
      expect(await take({ key: 'd-first', runRev: 2 })).toEqual(refused)
    })

    it('is good no more once its live deploy is taken down, though a deploy on its way keeps the row', async () => {
      await start('d-live')
      await goLive('d-live')
      await start('d-next')
      await h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-seed', new Date().toISOString(), null) // prettier-ignore
      expect(await take({ key: 'd-live' })).toEqual(refused)
      expect(await take({ key: 'd-next' })).toMatchObject({ taken: true })
    })

    // A takedown, or another deploy's failure, can take the key while a deploy is on its way.
    it('is written when its deploy goes live though the key was taken meanwhile', async () => {
      await start('d-new')
      await h.db.delete(h.schema.runReportKeys)
      await goLive('d-new')
      expect(await take({ key: 'd-new' })).toMatchObject({ taken: true })
      expect((await h.adapter.getRunControl('r-new', 'wf-enrich', 'org-acme'))?.reportKey).toBe('d-new') // prettier-ignore
    })

    it('leaves the key alone when a deploy that reports nothing goes live', async () => {
      await start('d-quiet', { reports: false })
      await h.adapter.settleDeployment('d-quiet', { status: 'success', serviceName: 'x' })
      expect(await take()).toMatchObject({ taken: true })
    })
  })

  // Where one Worker of the app's own runs every workflow's code and hosts its runs' trackers, a delivery
  // comes with no deploy's key. It is the organization's workflow and account or it is nothing, and it only
  // moves on a run that whoever started it recorded.
  describe('a delivery from the app’s own runtime, with no key', () => {
    const own = (more: Partial<RunDeliveryRecord> = {}) => take({ key: null, ...more })
    const startHere = () =>
      h.adapter.createRun({ id: 'r-api', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: 'order-42', status: 'queued', trigger: 'api', params: '{"a":1}' }) // prettier-ignore

    it('adds no run: one that outruns its run’s start changes nothing, and says the run is not recorded', async () => {
      expect(await own({ steps: [step('fetch', 1)] })).toEqual({ taken: false, why: 'unrecorded' })
      expect(await runOf()).toBeUndefined()
      expect(await h.count('workflow_run_steps')).toBe(0)
      // Once the start is there, the same delivery is the run's.
      await startHere()
      expect(await own({ steps: [step('fetch', 1)] })).toMatchObject({
        taken: true,
        runId: 'r-api',
      })
    })

    it('moves the recorded run on, steps and all, where no deploy has a key', async () => {
      await h.db.delete(h.schema.runReportKeys)
      await startHere()
      expect(await own({ status: 'waiting', steps: [step('fetch', 1, { output: '{"n":1}' })] })).toEqual({ taken: true, runId: 'r-api', becameErrored: false }) // prettier-ignore
      expect(await own({ at: LATER, runRev: 2, rev: 2, status: 'errored', endedBy: 'workflow', endedAt: LATER, error: '{"name":"Error","message":"boom"}' })).toEqual({ taken: true, runId: 'r-api', becameErrored: true }) // prettier-ignore
      expect(await runOf()).toMatchObject({ id: 'r-api', trigger: 'api', params: '{"a":1}', status: 'errored', runRev: 2 }) // prettier-ignore
      expect(await stepsOf('r-api')).toMatchObject([{ stepName: 'fetch', status: 'complete', output: '{"n":1}' }]) // prettier-ignore
      // Sent again, or an older one after it: nothing new.
      const before = await everything()
      expect(await own({ runRev: 1, status: 'running' })).toMatchObject({ taken: true })
      expect(await everything()).toBe(before)
    })

    it('gives another instance under the same id its own version and start, as a deploy’s own delivery does', async () => {
      await h.adapter.createRun({ id: 'r-api', workflowId: 'wf-enrich', versionId: 'v-enrich-1', versionNumber: 1, connectionId: 'c-seed', instanceId: 'order-42', status: 'queued', trigger: 'api', params: '{"a":1}', contentType: 'text/plain' }) // prettier-ignore
      await own({ runRev: 9, status: 'complete', endedBy: 'workflow', endedAt: AT })
      expect(await runOf()).toMatchObject({ versionNumber: 1, trigger: 'api', params: '{"a":1}' })
      await own({ at: LATER, generation: T + 1000, instanceAt: T + 900, runRev: 1, status: 'running', startedAt: LATER }) // prettier-ignore
      const run = (await runOf())!
      expect(run).toMatchObject({ id: 'r-api', versionId: 'v-enrich-2', versionNumber: 2, trigger: 'direct', params: null, contentType: null }) // prettier-ignore
      expect(new Date(run.createdAt as string).toISOString()).toBe(LATER)
    })

    it('is still taken for a run of a deploy that has been replaced since, which a key of that deploy is not', async () => {
      await startHere()
      await h.adapter.startDeployment(
        { id: 'd-new', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', reports: true }, // prettier-ignore
        '2020-01-01T00:00:00.000Z',
      )
      await h.adapter.settleDeployment('d-new', { status: 'success', serviceName: 'x', reports: true }) // prettier-ignore
      expect(await take({ key: 'key-1', runRev: 2 })).toEqual({ taken: false, why: 'key' })
      expect(await own({ runRev: 2, status: 'complete', endedBy: 'workflow', endedAt: AT })).toMatchObject({ taken: true, runId: 'r-api' }) // prettier-ignore
      expect(await runOf()).toMatchObject({ status: 'complete' })
    })

    it.each<[string, Partial<RunDeliveryRecord>]>([
      ['a workflow of another organization', { organizationId: 'org-globex' }],
      ['an account of another organization', { connectionId: 'c-other' }],
      ['a workflow that is not there', { workflowId: 'wf-none' }],
      ['another workflow’s run of the same id', { workflowId: 'wf-sync' }],
      ['a run on another account', { connectionId: 'c-second' }],
    ])('changes nothing when it names %s', async (_, wrong) => {
      await startHere()
      await h.db.insert(h.schema.connections).values([
        { id: 'c-other', organizationId: 'org-globex', provider: 'cloudflare', name: 'Theirs', credentials: '{}', createdBy: 'u-cleo', createdAt: AT, updatedAt: AT }, // prettier-ignore
        { id: 'c-second', organizationId: 'org-acme', provider: 'cloudflare', name: 'Second', credentials: '{}', createdBy: 'u-ama', createdAt: AT, updatedAt: AT }, // prettier-ignore
      ])
      const before = await everything()
      const taken = await own({ ...wrong, status: 'errored', runRev: 5 })
      expect(taken.taken).toBe(false)
      expect(await everything()).toBe(before)
    })
  })

  it('reads the snapshot a version went out with on the account, newest first', async () => {
    const of = { workflowId: 'wf-enrich', connectionId: 'c-seed', versionId: 'v-enrich-2', versionNumber: 2 } // prettier-ignore
    expect(await h.adapter.getDeployedSnapshot({ ...of, versionId: 'v-none', versionNumber: 99 })).toBeNull() // prettier-ignore
    const deploy = (id: string, more: Record<string, unknown>) =>
      h.db.insert(h.schema.deployments).values({ id, workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', serviceName: 'svc', status: 'success', createdAt: AT, ...more }) // prettier-ignore
    await deploy('d-old', { configSnapshot: '{"n":1}', createdAt: '2026-10-30T00:00:00.000Z' })
    await deploy('d-new', { configSnapshot: '{"n":2}' })
    await deploy('d-failed', { configSnapshot: '{"n":3}', status: 'failed', createdAt: LATER })
    expect(await h.adapter.getDeployedSnapshot(of)).toBe('{"n":2}')
  })

  it('reads a failed run with its place and the last step that failed, only for its organization', async () => {
    await take({ status: 'errored', steps: [step('first', 1, { status: 'errored', endedAt: AT }), step('last', 2, { status: 'errored', endedAt: LATER }), step('fine', 3)] }) // prettier-ignore
    expect(await h.adapter.getRunFailure('r-new', 'wf-enrich', 'org-acme')).toMatchObject({ step: 'last', place: { organizationId: 'org-acme' } }) // prettier-ignore
    expect(await h.adapter.getRunFailure('r-new', 'wf-enrich', 'org-other')).toBeNull()
  })

  describe('a key after a takedown', () => {
    const takeDown = (at: string) =>
      h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-seed', at, null)
    const underWay = (id: string) =>
      h.db.insert(h.schema.deployments).values({ id, workflowId: 'wf-enrich', versionId: 'v-enrich-2', connectionId: 'c-seed', serviceName: 'x', status: 'uploading', startedAt: new Date().toISOString(), createdAt: AT }) // prettier-ignore

    it('is gone after a takedown from that account, until a deploy starts there', async () => {
      await takeDown(new Date().toISOString())
      expect(await take()).toEqual({ taken: false, why: 'key' })
      await h.adapter.startDeployment(
        { id: 'd-next', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', reports: true }, // prettier-ignore
        '2020-01-01T00:00:00.000Z',
      )
      expect(await take()).toEqual({ taken: false, why: 'key' })
      expect(await take({ key: 'd-next' })).toMatchObject({ taken: true })
    })

    it('is kept for a deploy made ready or still under way during the takedown', async () => {
      await takeDown('2020-01-01T00:00:00.000Z')
      expect(await take()).toMatchObject({ taken: true })
      const now = new Date().toISOString()
      await underWay('d-under-way')
      await takeDown(now)
      expect(await take({ runRev: 2 })).toMatchObject({ taken: true })
    })

    it.each([
      ['failed', false],
      ['success', true],
    ] as const)(
      'stays good only if the deploy it was left to ends %s: %s',
      async (status, good) => {
        await underWay('d-under-way')
        await takeDown(new Date().toISOString())
        await h.adapter.settleDeployment('d-under-way', { status })
        expect((await take()).taken).toBe(good)
      },
    )

    // Told apart from a key that only does not hold now: the tracker of a deleted workflow's run is told
    // its delivery was taken, so it stops sending it.
    it('takes nothing for a deleted workflow, and says it is gone for good', async () => {
      // Deleted while deployed, as a delete allowed before it refused that: its Worker is still out.
      await h.db.delete(h.schema.workflows).where(eq(h.schema.workflows.id, 'wf-enrich'))
      expect(await take()).toEqual({ taken: false, why: 'gone' })
      expect(await runOf()).toBeUndefined()
      expect(await h.count('run_report_keys')).toBe(0)
    })
  })

  it('lets the start made here take over a run delivered first, as one record', async () => {
    await take()
    const started = { id: 'r-ours', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: 'order-42', deployedName: 'Lead-enrichment', trigger: 'dashboard' as const, params: '{"a":1}', status: 'queued' } // prettier-ignore
    expect(await h.adapter.createRunForInstance(started)).toMatchObject({ id: 'r-new', trigger: 'dashboard', params: '{"a":1}', deployedName: 'Lead-enrichment', status: 'running' }) // prettier-ignore
    expect(await h.adapter.createRunForInstance({ ...started, id: 'r-twice' })).toBeNull()
    expect(await h.count('workflow_runs', "instance_id = 'order-42'")).toBe(1)
  })

  describe('runs whose trackers have gone quiet', () => {
    const DAY = 24 * 3_600_000
    const NEVER = '2000-01-01T00:00:00.000Z'

    it('are marked lost when open and last heard from before the cut-off, and no others', async () => {
      await take({ id: 'r-quiet', instanceId: 'quiet', status: 'waiting', heardAt: T - 8 * DAY })
      await take({
        id: 'r-recent',
        instanceId: 'recent',
        status: 'waiting',
        heardAt: T - 6 * DAY,
      })
      await take({ id: 'r-done', instanceId: 'done', status: 'complete', endedBy: 'workflow', endedAt: AT, heardAt: T - 9 * DAY }) // prettier-ignore
      await h.adapter.createRun({ id: 'r-untracked', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: 'untracked', status: 'running', createdAt: '2026-10-01T00:00:00.000Z' }) // prettier-ignore
      expect(await h.adapter.markRunsNotHeardFrom(T - 7 * DAY, NEVER, LATER)).toBe(1)
      expect((await runOf('quiet'))?.status).toBe('lost')
      expect((await runOf('recent'))?.status).toBe('waiting')
      expect((await runOf('done'))?.status).toBe('complete')
      expect((await runOf('untracked'))?.status).toBe('running')
      expect(await h.adapter.markRunsNotHeardFrom(T - 7 * DAY, NEVER, LATER)).toBe(0)
    })

    it('are taken up again at the next word from the tracker, whatever its revision', async () => {
      await take({ instanceId: 'quiet', status: 'waiting', runRev: 4, heardAt: T - 8 * DAY })
      await h.adapter.markRunsNotHeardFrom(T - 7 * DAY, NEVER, LATER)
      await take({ instanceId: 'quiet', at: LATER, status: 'waiting', runRev: 4, heardAt: T })
      expect(await runOf('quiet')).toMatchObject({ status: 'waiting', runRev: 4, heardAt: T })
    })

    describe('an open run no tracker has delivered', () => {
      const CUT = '2026-10-15T00:00:00.000Z'
      const made = (id: string, more: Record<string, unknown> = {}) =>
        h.adapter.createRun({ id, workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: id, status: 'queued', createdAt: '2026-10-01T00:00:00.000Z', ...more }) // prettier-ignore

      it('is marked lost when created before the cut-off, and not when created after it', async () => {
        await made('old')
        await made('fresh', { createdAt: '2026-10-20T00:00:00.000Z' })
        expect(await h.adapter.markRunsNotHeardFrom(T - 7 * DAY, CUT, LATER)).toBe(1)
        expect((await runOf('old'))?.status).toBe('lost')
        expect((await runOf('fresh'))?.status).toBe('queued')
      })

      it('is left as it ended when it had ended', async () => {
        await made('done', { status: 'complete' })
        expect(await h.adapter.markRunsNotHeardFrom(T - 7 * DAY, CUT, LATER)).toBe(0)
        expect((await runOf('done'))?.status).toBe('complete')
      })

      it('is left alone when it is a function’s run', async () => {
        await made('fn')
        await h.db.update(h.schema.workflows).set({ kind: 'script' }).where(eq(h.schema.workflows.id, 'wf-enrich')) // prettier-ignore
        expect(await h.adapter.markRunsNotHeardFrom(T - 7 * DAY, CUT, LATER)).toBe(0)
        expect((await runOf('fn'))?.status).toBe('queued')
      })

      it('is taken up again when its tracker delivers afterwards', async () => {
        await made('order-42')
        await h.adapter.markRunsNotHeardFrom(T - 7 * DAY, CUT, LATER)
        expect((await runOf())?.status).toBe('lost')
        expect(await take({ at: LATER, status: 'running' })).toMatchObject({ taken: true })
        expect(await runOf()).toMatchObject({ status: 'running', heardAt: T - 5000 })
      })
    })
  })

  // Every delivery counted the run's steps to hold it to its limits: a long loop read its steps as many
  // times over as it had deliveries.
  describe('what a run’s deliveries have carried', () => {
    it('is kept on the run, and counts a step again each time it is delivered', async () => {
      await take({ steps: [step('ab', 1, { output: '"x"', error: 'boom', attempts: '[1]' })] })
      expect(await saidOf()).toEqual([1, 2, 3, 7])
      await take({ runRev: 2, steps: [step('ab', 2, { output: '"x"' }), step('c', 3)] })
      expect(await saidOf()).toEqual([3, 5, 6, 7])
      // An earlier tracker's steps are not written, so they are not counted.
      await take({ generation: T - 9000, runRev: 9, steps: [step('z', 9)] })
      expect(await saidOf()).toEqual([3, 5, 6, 7])
    })

    it('stands in for reading the steps while it is within the limit', async () => {
      await take({ stepsLimit: 3, steps: [step('a', 1), step('b', 2), step('c', 3)] })
      // Made to say less than is stored, which no delivery does: only a count of the steps would refuse.
      await setSaid(0)
      await take({ stepsLimit: 3, runRev: 2, steps: [step('d', 4)] })
      expect(await names()).toEqual(['a', 'b', 'c', 'd'])
    })

    it('holds a run to its limit all the same once it says more than the limit', async () => {
      // One step, delivered three times: said to be three, stored once.
      for (const rev of [1, 2, 3])
        await take({ stepsLimit: 3, runRev: rev, steps: [step('a', rev)] })
      expect(await saidOf()).toEqual([3, 3, 0, 0])
      await take({ stepsLimit: 3, runRev: 4, steps: [step('b', 4), step('c', 5)] })
      expect(await names()).toEqual(['a', 'b', 'c'])
      await take({ stepsLimit: 3, runRev: 5, steps: [step('d', 6)] })
      expect(await names()).toEqual(['a', 'b', 'c'])
    })

    // A step is delivered as it starts, as it ends and on every resend: left alone the figure would pass
    // the limit when the run was half way there, and every delivery after that would read its steps.
    it('is put back to what is stored once it has passed a limit, and counts on from there', async () => {
      const limits = { stepsLimit: 5, namesLimit: 100 }
      for (const rev of [1, 2, 3, 4, 5])
        await take({ ...limits, runRev: rev, steps: [step('a', rev)] })
      expect((await saidOf()).slice(0, 2)).toEqual([5, 5])
      // The sixth says six, which is past the limit: the steps are read, and there is one.
      await take({ ...limits, runRev: 6, steps: [step('a', 6)] })
      expect((await saidOf()).slice(0, 2)).toEqual([1, 6])
      await take({ ...limits, runRev: 7, steps: [step('b', 7), step('c', 8)] })
      expect(await names()).toEqual(['a', 'b', 'c'])
      expect((await saidOf()).slice(0, 2)).toEqual([3, 8])
    })

    it('is no longer kept for a run whose steps are at the limit, which is read each time', async () => {
      await take({ stepsLimit: 2, steps: [step('a', 1), step('b', 2)] })
      await take({ stepsLimit: 2, runRev: 2, steps: [step('c', 3)] })
      expect(await names()).toEqual(['a', 'b'])
      expect((await saidOf())[0]).toBe(1_000_000_000)
      // Still held to it, and still moved on.
      await take({ stepsLimit: 2, runRev: 3, steps: [step('d', 4), step('b', 5, { status: 'errored' })] }) // prettier-ignore
      expect((await stepsOf('r-new')).map((kept) => [kept.stepName, kept.status])).toEqual([['a', 'complete'], ['b', 'errored']]) // prettier-ignore
      expect((await saidOf())[0]).toBe(1_000_000_000)
    })

    // The run the app adds when it starts one: left uncounted, each of its deliveries read its steps.
    it('starts from nothing on a run the app started itself', async () => {
      await h.adapter.createRunForInstance({ id: 'r-new', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: 'order-42', status: 'queued', trigger: 'api' }) // prettier-ignore
      expect(await saidOf()).toEqual([0, 0, 0, 0])
      await take({ steps: [step('ab', 1)] })
      expect(await saidOf()).toEqual([1, 2, 0, 0])
    })

    it('counts the steps of a run from before it was kept, and leaves that run uncounted', async () => {
      await take({ stepsLimit: 2, steps: [step('a', 1), step('b', 2)] })
      await setSaid(null)
      await take({ stepsLimit: 2, runRev: 2, steps: [step('c', 3)] })
      expect(await names()).toEqual(['a', 'b'])
      expect(await saidOf()).toEqual([null, null, null, null])
    })

    it('cuts an output to the room left once more has been said than fits', async () => {
      await take({ outputsLimit: 10, steps: [step('a', 1, { output: '"123456"' })] })
      expect(await saidOf()).toEqual([1, 1, 8, 0])
      await take({ outputsLimit: 10, runRev: 2, steps: [step('b', 2, { output: '"abcdef"' })] })
      const kept = await stepsOf('r-new')
      expect(kept.map((row) => [row.stepName, row.output])).toEqual([['a', '"123456"'], ['b', '"a']]) // prettier-ignore
    })
  })

  // Nothing removed a run before: the table grew for as long as workflows ran.
  describe('runs past their retention', () => {
    const CUT = '2026-08-01T00:00:00.000Z'
    const ended = (id: string, createdAt: string, status = 'complete') =>
      h.adapter.createRun({ id, workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: id, status, createdAt, updatedAt: createdAt }) // prettier-ignore

    it('are deleted with their steps when over or lost, and no others', async () => {
      await take({ id: 'r-old', instanceId: 'old', at: '2026-07-01T00:00:00.000Z', status: 'complete', endedBy: 'workflow', endedAt: '2026-07-01T00:00:00.000Z', steps: [step('fetch', 1)] }) // prettier-ignore
      await ended('lost', '2026-07-02T00:00:00.000Z', 'lost')
      await ended('failed', '2026-07-03T00:00:00.000Z', 'errored')
      // Still going, however old: its tracker would only deliver it again.
      await ended('waiting', '2026-06-01T00:00:00.000Z', 'waiting')
      await ended('recent', '2026-08-02T00:00:00.000Z')
      expect(await stepsOf('r-old')).toHaveLength(1)

      expect(await h.adapter.purgeRuns(CUT, 100)).toBe(3)
      expect(await stepsOf('r-old')).toEqual([])
      for (const gone of ['old', 'lost', 'failed']) expect(await runOf(gone)).toBeUndefined()
      for (const kept of ['waiting', 'recent']) expect(await runOf(kept)).toBeDefined()
      expect(await h.adapter.purgeRuns(CUT, 100)).toBe(0)
    })

    it('go a batch at a time, oldest first', async () => {
      await ended('second', '2026-07-02T00:00:00.000Z')
      await ended('first', '2026-07-01T00:00:00.000Z')
      await ended('third', '2026-07-03T00:00:00.000Z')
      expect(await h.adapter.purgeRuns(CUT, 2)).toBe(2)
      expect(await runOf('first')).toBeUndefined()
      expect(await runOf('second')).toBeUndefined()
      expect(await runOf('third')).toBeDefined()
    })

    // A workflow can sleep for months: its run is kept from when it ended, not from when it began.
    it('are kept when they began long ago and ended lately', async () => {
      await h.adapter.createRun({ id: 'slept', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: 'slept', status: 'complete', createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-08-05T00:00:00.000Z' }) // prettier-ignore
      expect(await h.adapter.purgeRuns(CUT, 100)).toBe(0)
      expect(await runOf('slept')).toBeDefined()
    })

    it('pass over the oldest a caller could not delete', async () => {
      await ended('first', '2026-07-01T00:00:00.000Z')
      await ended('second', '2026-07-02T00:00:00.000Z')
      expect(await h.adapter.purgeRuns(CUT, 1, 1)).toBe(1)
      expect(await runOf('first')).toBeDefined()
      expect(await runOf('second')).toBeUndefined()
    })
  })
  describe('a call its own function reported', () => {
    const asFunction = () =>
      h.db.update(h.schema.workflows).set({ kind: 'script' }).where(eq(h.schema.workflows.id, 'wf-enrich')) // prettier-ignore
    beforeEach(asFunction)

    const report = (
      run: Partial<CallReportRecord['run']> = {},
      more: Partial<CallReportRecord> = {},
    ): CallReportRecord => ({
      organizationId: 'org-acme',
      workflowId: 'wf-enrich',
      connectionId: 'c-seed',
      key: 'key-1',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      at: AT,
      ...more,
      run: {
        id: 'r-call',
        instanceId: 'call_abcdefghijkl',
        trigger: 'schedule',
        params: '{"city":"paris"}',
        contentType: null,
        status: 'complete',
        output: '{"city":"Paris"}',
        error: null,
        responseStatus: 200,
        durationMs: 1_000,
        startedAt: '2026-11-01T11:59:58.000Z',
        endedAt: '2026-11-01T11:59:59.000Z',
        ...run,
      },
    })

    it('is recorded as a run of the key’s workflow, account and version', async () => {
      expect(await h.adapter.recordCallReport(report())).toEqual({ taken: true, runId: 'r-call', added: true }) // prettier-ignore
      expect(await runOf('call_abcdefghijkl')).toMatchObject({
        id: 'r-call',
        workflowId: 'wf-enrich',
        connectionId: 'c-seed',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        trigger: 'schedule',
        status: 'complete',
        params: '{"city":"paris"}',
        output: '{"city":"Paris"}',
        responseStatus: 200,
        durationMs: 1_000,
        stepsSaid: 0,
        // Recorded as of when it was taken; when the function says it ran is kept beside it. Its last
        // update is its own time on from there, which is how a list reads how long a run took.
        createdAt: AT,
        updatedAt: new Date(Date.parse(AT) + 1_000).toISOString(),
        startedAt: '2026-11-01T11:59:58.000Z',
        endedAt: '2026-11-01T11:59:59.000Z',
      })
    })

    it('leaves a run already under that id as it is', async () => {
      await h.adapter.recordCallReport(report({ status: 'errored', error: 'no answer' }))
      const again = report({ id: 'r-other', status: 'complete', error: null })
      expect(await h.adapter.recordCallReport(again)).toEqual({ taken: true, runId: 'r-call', added: false }) // prettier-ignore
      expect(await runOf('call_abcdefghijkl')).toMatchObject({ id: 'r-call', status: 'errored', error: 'no answer' }) // prettier-ignore
    })

    // A function's code holds its deploy's token, and a workflow's tracker its own: neither passes for
    // the other, so no token delivers a run over a call the app recorded, or reports calls of a workflow.
    it('is taken only under a function’s key, which delivers no run', async () => {
      expect(await h.adapter.recordRunDelivery(delivery({ instanceId: 'call_abcdefghijkl' }))).toEqual({ taken: false, why: 'key' }) // prettier-ignore
      await h.db.update(h.schema.workflows).set({ kind: 'workflow' }).where(eq(h.schema.workflows.id, 'wf-enrich')) // prettier-ignore
      expect(await h.adapter.recordCallReport(report())).toEqual({ taken: false, why: 'key' })
      expect(await runOf('call_abcdefghijkl')).toBeUndefined()
    })

    it.each([
      ['another key', { key: 'key-other' }, 'key'],
      ['another organization', { organizationId: 'org-other' }, 'key'],
      ['an account that is gone', { connectionId: 'c-none' }, 'gone'],
      ['a workflow that is gone', { workflowId: 'wf-none' }, 'gone'],
    ] as const)('writes nothing under %s', async (_what, more, why) => {
      expect(await h.adapter.recordCallReport(report({}, more))).toEqual({ taken: false, why })
      expect(await runOf('call_abcdefghijkl')).toBeUndefined()
    })

    it('adds no more calls than a function may report in a minute, by when they were taken', async () => {
      const { workflowRuns, workflowRunSteps, runReportKeys, workflows, workflowVersions, projects, connections, deployments } = h.schema // prettier-ignore
      const capped = new RunDeliveriesAdapter(
        h.db,
        { runs: workflowRuns, steps: workflowRunSteps, keys: runReportKeys, workflows, versions: workflowVersions, projects, connections, deployments }, // prettier-ignore
        dialect === 'pg' ? 'pg' : 'sqlite',
        2,
      )
      const one = (n: number, more: Partial<CallReportRecord> = {}) =>
        capped.recordCall(
          // Each says it began long before: a report's own times take up no less room.
          report({ id: `r-call-${n}`, instanceId: `call_${String(n).padStart(12, '0')}`, startedAt: '2026-11-01T11:00:00.000Z' }, more), // prettier-ignore
        )
      expect(await one(1)).toMatchObject({ added: true })
      expect(await one(2)).toMatchObject({ added: true })
      expect(await one(3)).toEqual({ taken: false, why: 'cap' })
      // One already recorded is still answered as taken.
      expect(await one(1)).toEqual({ taken: true, runId: 'r-call-1', added: false })
      // A call the app made and recorded itself takes up none of it.
      await h.adapter.createRun({ id: 'r-own', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-seed', instanceId: 'call_ownownownown', status: 'complete', trigger: 'api', createdAt: '2026-11-01T12:01:30.000Z', updatedAt: '2026-11-01T12:01:30.000Z' }) // prettier-ignore
      // A minute on there is room again.
      expect(await one(5, { at: '2026-11-01T12:02:00.000Z' })).toMatchObject({ added: true })
      expect(await one(6, { at: '2026-11-01T12:02:00.000Z' })).toMatchObject({ added: true })
      expect(await one(7, { at: '2026-11-01T12:02:00.000Z' })).toEqual({ taken: false, why: 'cap' })
    })
  })
})
