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
import type { RunCheckTimes } from '../types.js'

// The background sync looks at a run when it is due, takes it for itself, and
// moves it on — a run it can't read is looked at again later, never lost.

const at = (minutes: number) => new Date(Date.UTC(2026, 10, 1, 12, minutes)).toISOString()
const NOW = at(0)

const TIMES: RunCheckTimes = {
  now: NOW,
  reported: [at(1), at(5)],
  reportedLater: at(360),
  byAge: [{ createdAfter: at(-5), at: at(0.1) }],
  older: at(4),
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('due run checks on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedDeployAccount(h)
    // The seed's own running call has no account; it is not what is asked about here.
    await h.db.delete(h.schema.workflowRuns)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const run = (id: string, more: Record<string, unknown> = {}) => ({
    id,
    workflowId: 'wf-enrich',
    versionId: null,
    connectionId: 'c-seed',
    instanceId: `i-${id}`,
    status: 'running',
    checkAt: at(-1),
    createdAt: at(-120),
    updatedAt: at(-120),
    ...more,
  })
  const put = (...rows: ReturnType<typeof run>[]) => h.db.insert(h.schema.workflowRuns).values(rows)
  const held = async (id: string) =>
    (
      await h.db
        .select({
          checkAt: h.schema.workflowRuns.checkAt,
          attempts: h.schema.workflowRuns.checkAttempts,
          status: h.schema.workflowRuns.status,
          reported: h.schema.workflowRuns.reported,
        })
        .from(h.schema.workflowRuns)
        .where(eq(h.schema.workflowRuns.id, id))
    )[0] as { checkAt: string | null; attempts: number; status: string; reported: number }
  const claim = async (limit = 200, except: string[] = []) =>
    (await h.adapter.claimDueRuns(TIMES, limit, except)).map((t) => t.entry.run.id).sort()

  it('brings forward only the runs that wait longer', async () => {
    await put(
      run('later', { checkAt: at(360) }),
      run('sooner', { checkAt: at(1) }),
      run('over', { checkAt: null, status: 'complete' }),
    )
    await h.adapter.bringRunChecksForward(['later', 'sooner', 'over'], at(5))
    expect((await held('later')).checkAt).toBe(at(5))
    expect((await held('sooner')).checkAt).toBe(at(1))
    expect((await held('over')).checkAt).toBeNull()
  })

  it('takes only what is due, longest due first, up to its limit', async () => {
    await put(
      run('late', { checkAt: at(-30) }),
      run('later', { checkAt: at(-10) }),
      run('not-yet', { checkAt: at(1) }),
      run('never', { checkAt: null }),
      run('ended', { status: 'complete', checkAt: at(-60) }),
    )
    expect(await claim(1)).toEqual(['late'])
    expect(await claim()).toEqual(['later'])
    expect(await claim()).toEqual([])
  })

  it('lets workflows take turns, however many one has due', async () => {
    await put(
      ...Array.from({ length: 6 }, (_, n) => run(`many-${n}`, { checkAt: at(-60 + n) })),
      run('only', { workflowId: 'wf-sync', checkAt: at(-1) }),
    )
    expect((await claim(2)).sort()).toEqual(['many-0', 'only'])
    expect((await claim(2)).sort()).toEqual(['many-1', 'many-2'])
  })

  it('never gives two claims the same run', async () => {
    await put(...Array.from({ length: 8 }, (_, n) => run(`r${n}`)))
    const [one, two] = await Promise.all([claim(4), claim(4)])
    const again = await claim()
    expect(new Set([...one, ...two, ...again]).size).toBe(one.length + two.length + again.length)
    expect(one.length + two.length + again.length).toBe(8)
  })

  it.each([
    ['one just started stays close', { createdAt: at(-1) }, at(0.1)],
    ['an older one is further off', {}, at(4)],
    ['a reported one waits its first step', { reported: 1 }, at(1)],
    ['then its second', { reported: 1, checkAttempts: 1 }, at(5)],
    ['then the last, for good', { reported: 1, checkAttempts: 9 }, at(360)],
  ])('moves a run it takes on: %s', async (_what, more, next) => {
    await put(run('r', more))
    await claim()
    expect((await held('r')).checkAt).toBe(next)
  })

  it('carries more runs than a statement binds parameters', async () => {
    for (let n = 0; n < 130; n += 5) {
      await put(...Array.from({ length: 5 }, (_, i) => run(`r${n + i}`)))
    }
    expect(await claim()).toHaveLength(130)
  })

  it('leaves out the providers it is told to, and keeps a run whose account is gone', async () => {
    await put(run('here'), run('lost', { connectionId: null }))
    expect(await claim(200, ['cloudflare'])).toEqual(['lost'])
    expect(await claim()).toEqual(['here'])
  })

  it('leaves out the accounts it is told to, and keeps a run whose account is gone', async () => {
    await put(run('here'), run('lost', { connectionId: null }))
    const taken = await h.adapter.claimDueRuns(TIMES, 200, [], ['c-seed'])
    expect(taken.map((t) => t.entry.run.id)).toEqual(['lost'])
    expect((await held('here')).attempts).toBe(0)
    expect(await claim()).toEqual(['here'])
  })

  it('pushes back an account’s runs and gives back the looks that were not had', async () => {
    await put(
      run('read', { reported: 1, checkAttempts: 3, checkAt: at(-30) }),
      run('failed', { reported: 1, checkAttempts: 1, checkAt: at(-30) }),
      run('waiting', { checkAt: at(-1), checkAttempts: 2 }),
      run('far', { checkAt: at(90) }),
      run('elsewhere', { connectionId: null }),
      run('ended', { status: 'errored', checkAt: null }),
    )
    await h.adapter.claimDueRuns({ ...TIMES, now: at(-2) }, 5)
    await h.adapter.postponeRunChecks('c-seed', {
      unread: ['read'],
      failed: ['failed'],
      until: at(2),
      failedUntil: at(3),
    })
    expect(await held('read')).toMatchObject({ checkAt: at(2), attempts: 3 })
    expect(await held('failed')).toMatchObject({ checkAt: at(3), attempts: 1 })
    expect(await held('waiting')).toMatchObject({ checkAt: at(2), attempts: 2 })
    expect((await held('far')).checkAt).toBe(at(90))
    expect((await held('elsewhere')).checkAt).toBe(at(-1))
    expect((await held('ended')).checkAt).toBeNull()
  })

  it('is due from its start, unless it has ended or its provider tells of its end', async () => {
    const started = (id: string, more: object) =>
      h.adapter.createRun({
        id,
        workflowId: 'wf-enrich',
        versionId: null,
        versionNumber: null,
        connectionId: 'c-seed',
        instanceId: `i-${id}`,
        status: 'queued',
        createdAt: at(-3),
        ...more,
      })
    await started('run', {})
    await started('call', { status: 'complete' })
    await started('told', { unchecked: true })
    expect((await held('run')).checkAt).toBe(at(-3))
    expect((await held('call')).checkAt).toBeNull()
    expect((await held('told')).checkAt).toBeNull()
  })

  it('is never due once ended, and due again from the start when set going', async () => {
    await put(
      run('ends', { checkAttempts: 4 }),
      run('revived', { status: 'errored', checkAt: null, checkAttempts: 4 }),
      run('resumed', { status: 'paused', checkAt: at(600), checkAttempts: 4 }),
      run('told', { status: 'paused', checkAt: null }),
      run('moves', { status: 'queued', checkAt: at(3), checkAttempts: 1 }),
    )
    await h.adapter.updateRunFromStatus('ends', 'running', { status: 'complete' })
    await h.adapter.updateRunFromStatus('revived', 'errored', { status: 'running' })
    await h.adapter.updateRunFromStatus('moves', 'queued', { status: 'running' })
    await h.adapter.updateRun('resumed', { status: 'running' })
    await h.adapter.updateRun('told', { status: 'running' })
    expect((await held('ends')).checkAt).toBeNull()
    expect(await held('revived')).toMatchObject({ checkAt: expect.any(String), attempts: 0 })
    expect(await held('moves')).toMatchObject({ checkAt: at(3), attempts: 1 })
    const resumed = await held('resumed')
    expect(resumed.attempts).toBe(0)
    expect(resumed.checkAt).not.toBe(at(600))
    expect((await held('told')).checkAt).toBeNull()
  })

  it('does not write a step again that says what it said', async () => {
    await put(run('r'))
    const step = {
      id: 's-1',
      stepName: 'one',
      kind: 'do',
      stepIndex: 1,
      status: 'running',
      attemptCount: 1,
    }
    const updatedAt = async () =>
      (
        await h.db
          .select({ at: h.schema.workflowRunSteps.updatedAt })
          .from(h.schema.workflowRunSteps)
      )[0].at
    await h.adapter.upsertRunSteps('r', [step])
    const first = await updatedAt()
    await new Promise((resolve) => setTimeout(resolve, 5))
    await h.adapter.upsertRunSteps('r', [{ ...step, id: 's-2' }])
    expect(await updatedAt()).toBe(first)
    await h.adapter.upsertRunSteps('r', [{ ...step, output: '{}' }])
    expect(await updatedAt()).not.toBe(first)
  })
})
