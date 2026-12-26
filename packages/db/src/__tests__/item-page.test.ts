import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  type Harness,
  d1Harness,
  NOW,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

// Every test opens its own Postgres; under a parallel `pnpm test` that can run
// past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// The reads behind a workflow's or function's own page: the head, each tab,
// and the dialogs. On all three drivers: the rows are JSON built in SQL.

// wf-enrich, on c-seed: d-1 (v1) then d-2 (v2) live; runs r-1 (old), r-2
// errored and r-3 complete in the day.
describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('an item page on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedDeployAccount(h)
    await h.db
      .insert(h.schema.projectConnections)
      .values({ projectId: 'p-101', connectionId: 'c-seed', isDefault: true, createdAt: T0 })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  function lock(versionId: string) {
    return h.db
      .update(h.schema.workflowVersions)
      .set({ locked: 1 })
      .where(eq(h.schema.workflowVersions.id, versionId))
  }

  async function account(id: string, name: string, organizationId = 'org-acme') {
    await h.db.insert(h.schema.connections).values({
      id,
      organizationId,
      provider: 'cloudflare',
      name,
      credentials: '{}',
      createdBy: 'u-ama',
      createdAt: T0,
      updatedAt: T0,
    })
  }

  function deploy(values: Record<string, unknown>) {
    const at = (values.createdAt as string) ?? '2026-10-25T00:00:00.000Z'
    return h.db.insert(h.schema.deployments).values({
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-1',
      versionNumber: 1,
      connectionId: 'c-seed',
      serviceName: 'worker',
      status: 'success',
      createdAt: at,
      ...values,
    })
  }

  describe('head', () => {
    it('names the item, counts its tabs and says what is live', async () => {
      expect(await h.adapter.getItemHead('wf-enrich')).toEqual({
        id: 'wf-enrich',
        name: 'Lead enrichment',
        description: null,
        kind: 'workflow',
        workspaceId: 'ws-sales',
        currentVersionId: null,
        runCount: 3,
        deployCount: 2,
        live: { versionId: 'v-enrich-2', version: 2, locked: false },
        deployBlocked: false,
        dropped: false,
        stamp: expect.any(String),
      })
    })

    it('has HTTP off, for a function, only when no account’s live version answers a request', async () => {
      await h.db
        .update(h.schema.workflows)
        .set({ kind: 'script' })
        .where(eq(h.schema.workflows.id, 'wf-enrich'))
      const ir = (trigger: unknown) =>
        h.db
          .update(h.schema.workflowVersions)
          .set({ ir: JSON.stringify({ trigger }) })
          .where(eq(h.schema.workflowVersions.id, 'v-enrich-2'))
      await ir({ inputs: [], http: { method: 'POST' } })
      expect((await h.adapter.getItemHead('wf-enrich'))?.httpOff).toBe(false)
      await ir({ inputs: [], schedules: [{ cron: '0 9 * * *' }] })
      expect((await h.adapter.getItemHead('wf-enrich'))?.httpOff).toBe(true)
      // A trigger of an older shape is no Trigger node: that version is called as one with none.
      await ir({ type: 'http' })
      expect((await h.adapter.getItemHead('wf-enrich'))?.httpOff).toBe(false)
      await ir({ inputs: [], schedules: [{ cron: '0 9 * * *' }] })
      // A second account runs v1, which has no Trigger node: that one answers.
      await account('c-two', 'Second')
      await h.db
        .insert(h.schema.projectConnections)
        .values({ projectId: 'p-101', connectionId: 'c-two', createdAt: T0 })
      await deploy({ id: 'd-two', connectionId: 'c-two' })
      expect((await h.adapter.getItemHead('wf-enrich'))?.httpOff).toBe(false)
      // A graph nested deeper than SQLite reads is no Trigger node, and the head still answers.
      await h.db
        .update(h.schema.workflowVersions)
        .set({ ir: `{"trigger":{"schedules":[],"deep":${'['.repeat(1100)}${']'.repeat(1100)}}}` })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      expect((await h.adapter.getItemHead('wf-enrich'))?.httpOff).toBe(false)
      await h.db.update(h.schema.deployments).set({ connectionId: null })
      expect((await h.adapter.getItemHead('wf-enrich'))?.httpOff).toBe(false)
    })

    it('has no URL, for a function, only when no account it is live on has one to call it at', async () => {
      await h.db
        .update(h.schema.workflows)
        .set({ kind: 'script' })
        .where(eq(h.schema.workflows.id, 'wf-enrich'))
      await h.db.update(h.schema.deployments).set({ serviceUrl: null })
      expect((await h.adapter.getItemHead('wf-enrich'))?.noUrl).toBe(true)
      // A second account answers at its workers.dev address: it can be called there.
      await account('c-two', 'Second')
      await h.db
        .insert(h.schema.projectConnections)
        .values({ projectId: 'p-101', connectionId: 'c-two', createdAt: T0 })
      await deploy({ id: 'd-two', connectionId: 'c-two', serviceUrl: 'https://w.acme.workers.dev' })
      expect((await h.adapter.getItemHead('wf-enrich'))?.noUrl).toBe(false)
      // A workflow is started without its URL: it never says so.
      await h.db
        .update(h.schema.workflows)
        .set({ kind: 'workflow' })
        .where(eq(h.schema.workflows.id, 'wf-enrich'))
      await h.db.update(h.schema.deployments).set({ serviceUrl: null })
      expect((await h.adapter.getItemHead('wf-enrich'))?.noUrl).toBeUndefined()
    })

    it('is blocked only when every account runs a locked version', async () => {
      await lock('v-enrich-2')
      expect(await h.adapter.getItemHead('wf-enrich')).toMatchObject({
        live: { locked: true },
        deployBlocked: true,
      })
      await account('c-two', 'Second')
      await deploy({ id: 'd-two', connectionId: 'c-two' })
      expect(await h.adapter.getItemHead('wf-enrich')).toMatchObject({
        live: { versionId: 'v-enrich-1', locked: false },
        deployBlocked: false,
      })
    })

    it('keeps a deleted version’s number, and ignores an account that is gone', async () => {
      await h.db
        .update(h.schema.deployments)
        .set({ versionId: null })
        .where(eq(h.schema.deployments.id, 'd-2'))
      expect((await h.adapter.getItemHead('wf-enrich'))?.live).toEqual({
        versionId: null,
        version: 2,
        locked: false,
      })
      await h.db.update(h.schema.deployments).set({ connectionId: null })
      expect(await h.adapter.getItemHead('wf-enrich')).toMatchObject({
        live: null,
        deployBlocked: false,
        deployCount: 2,
      })
    })

    it('never names another organization’s account', async () => {
      await account('c-g', 'Globex account', 'org-globex')
      await deploy({ id: 'd-g', connectionId: 'c-g' })
      expect((await h.adapter.getItemHead('wf-enrich'))?.live?.versionId).toBe('v-enrich-2')
      expect(await h.adapter.listItemLiveAccounts('wf-enrich')).toHaveLength(1)
      const page = await h.adapter.listItemDeployments('wf-enrich')
      expect(page.data[0]).toMatchObject({ id: 'd-g', account: null, offered: false })
    })

    it('is null for a workflow that isn’t there', async () => {
      expect(await h.adapter.getItemHead('wf-none')).toBeNull()
      expect(await h.adapter.getItemOverview('wf-none', NOW)).toBeNull()
      expect(await h.adapter.getItemRemoval('wf-none', { userId: 'u-ama' })).toBeNull()
    })
  })

  describe('the head’s stamp', () => {
    const stamps = async () => {
      const head = await h.adapter.getItemHead('wf-enrich')
      const overview = await h.adapter.getItemOverview('wf-enrich', NOW)
      const runs = await h.adapter.listItemRuns('wf-enrich', NOW)
      const deployments = await h.adapter.listItemDeployments('wf-enrich')
      return [head?.stamp, overview?.headStamp, runs.first?.headStamp, deployments.first?.headStamp]
    }
    const change = (
      table: 'workflows' | 'workflowVersions' | 'deployments',
      id: string,
      values: object,
    ) => h.db.update(h.schema[table]).set(values).where(eq(h.schema[table].id, id))

    it('is one text wherever it is read, and holds while nothing changes', async () => {
      const read = await stamps()
      expect(new Set(read).size).toBe(1)
      expect(read[0]).toEqual(expect.any(String))
      expect(await stamps()).toEqual(read)
    })

    it.each<[string, () => Promise<unknown>]>([
      ['a rename', () => h.adapter.updateWorkflow('wf-enrich', { name: 'Renamed' })],
      [
        'a saved version',
        () => change('workflows', 'wf-enrich', { currentVersionId: 'v-enrich-2' }),
      ],
      ['a lock on what is live', () => lock('v-enrich-2')],
      ['the live version deleted', () => change('deployments', 'd-2', { versionId: null })],
      ['its account taken from the project', () => h.db.delete(h.schema.projectConnections)],
      ['a takedown', () => change('deployments', 'd-2', { status: 'taken_down' })],
      [
        'a deploy to a second account',
        async () => {
          await account('c-two', 'Second')
          await deploy({ id: 'd-two', connectionId: 'c-two', createdAt: T0 })
        },
      ],
      [
        'a run that is gone',
        () => h.db.delete(h.schema.workflowRuns).where(eq(h.schema.workflowRuns.id, 'r-1')),
      ],
    ])('changes everywhere with %s', async (_, act) => {
      const [before] = await stamps()
      await act()
      const after = await stamps()
      expect(new Set(after).size).toBe(1)
      expect(after[0]).not.toBe(before)
    })

    it('changes with a lock on an older account’s version', async () => {
      await account('c-two', 'Second')
      await deploy({ id: 'd-two', connectionId: 'c-two', createdAt: T0 })
      const [before] = await stamps()
      await change('workflowVersions', 'v-enrich-1', { locked: 1 })
      expect((await stamps())[0]).not.toBe(before)
    })
  })

  describe('overview', () => {
    it('carries the band, the day and the newest runs', async () => {
      const overview = (await h.adapter.getItemOverview('wf-enrich', NOW))!
      expect(overview).toMatchObject({
        live: [
          {
            accountId: 'c-seed',
            account: 'Seed account',
            version: 2,
            versionId: 'v-enrich-2',
            at: '2026-10-22T00:00:00.000Z',
            redeployable: true,
          },
        ],
        callTarget: null,
        dropped: false,
        latest: { version: 2, at: T0 },
        // r-3, the day's one run that finished well, ended as it started.
        took: { p50Ms: 0, p95Ms: 0 },
        libraryUpdates: [],
        ranEver: true,
        headStamp: expect.any(String),
      })
      expect(overview.runs24h).toMatchObject({ all: 2, failed: 1 })
      expect(overview.runs24h.byHour).toHaveLength(24)
      expect(overview.recent.map((r) => r.id)).toEqual(['r-3', 'r-2', 'r-1'])
      expect(overview.recent[0]).toEqual({
        id: 'r-3',
        status: 'complete',
        createdAt: '2026-10-28T02:00:00.000Z',
        updatedAt: '2026-10-28T02:00:00.000Z',
      })
    })

    it('can’t redeploy a locked version, or to an account the project dropped', async () => {
      await lock('v-enrich-2')
      const locked = await h.adapter.getItemOverview('wf-enrich', NOW)
      expect(locked?.live[0]?.redeployable).toBe(false)
      await h.db.update(h.schema.workflowVersions).set({ locked: 0 })
      await h.db.delete(h.schema.projectConnections)
      const dropped = await h.adapter.getItemOverview('wf-enrich', NOW)
      expect(dropped?.live[0]?.redeployable).toBe(false)
    })

    it('names a function’s newest deploy to judge its URL, and no workflow’s', async () => {
      await deploy({
        id: 'd-fn',
        workflowId: 'wf-fn',
        versionId: null,
        serviceUrl: 'https://relay.example.workers.dev',
      })
      expect((await h.adapter.getItemOverview('wf-fn', NOW))?.callTarget).toEqual({
        serviceUrl: 'https://relay.example.workers.dev',
        provider: 'cloudflare',
      })
    })
  })

  it('lists versions with their lock and whether an account runs them', async () => {
    await lock('v-enrich-1')
    const page = await h.adapter.listItemVersions('wf-enrich')
    expect(page).toEqual({
      nextCursor: null,
      data: [
        {
          id: 'v-enrich-2',
          version: 2,
          locked: false,
          live: true,
          deployBlocked: false,
          createdAt: T0,
          createdByName: null,
        },
        {
          id: 'v-enrich-1',
          version: 1,
          locked: true,
          live: false,
          deployBlocked: false,
          createdAt: T0,
          createdByName: null,
        },
      ],
    })
    const first = await h.adapter.listItemVersions('wf-enrich', { limit: 1 })
    const next = await h.adapter.listItemVersions('wf-enrich', {
      limit: 1,
      cursor: first.nextCursor,
    })
    expect(next.data.map((v) => v.id)).toEqual(['v-enrich-1'])
  })

  describe('runs', () => {
    it('names each run’s version, kept once the version is deleted', async () => {
      const runs = h.schema.workflowRuns
      await h.db.update(runs).set({ versionId: 'v-enrich-2' }).where(eq(runs.id, 'r-3'))
      await h.db.update(runs).set({ versionNumber: 7 }).where(eq(runs.id, 'r-2'))
      const page = await h.adapter.listItemRuns('wf-enrich', NOW)
      expect(page.data.map((r) => [r.id, r.version])).toEqual([
        ['r-3', 2],
        ['r-2', 7],
        ['r-1', null],
      ])
      expect(page.data[0]).toEqual({
        id: 'r-3',
        status: 'complete',
        version: 2,
        createdAt: '2026-10-28T02:00:00.000Z',
        updatedAt: '2026-10-28T02:00:00.000Z',
      })
    })

    it('counts on the whole list’s first page only, and pages without gaps', async () => {
      const first = await h.adapter.listItemRuns('wf-enrich', NOW, { limit: 2 })
      expect(first.first).toEqual({
        day: { all: 2, failed: 1 },
        headStamp: expect.any(String),
      })
      const next = await h.adapter.listItemRuns('wf-enrich', NOW, {
        limit: 2,
        cursor: first.nextCursor,
      })
      expect(next).toMatchObject({ data: [{ id: 'r-1' }], nextCursor: null })
      expect(next).not.toHaveProperty('first')
      const failed = await h.adapter.listItemRuns('wf-enrich', NOW, undefined, { failed: true })
      expect(failed.data.map((r) => r.id)).toEqual(['r-2'])
      expect(failed).not.toHaveProperty('first')
    })

    it('reads the named runs’ statuses, only this workflow’s', async () => {
      const ids = ['r-2', 'r-5', 'r-none']
      expect(await h.adapter.listItemRunStatuses('wf-enrich', ids)).toEqual([
        { id: 'r-2', status: 'errored' },
      ])
      // Past D1's 100 parameters.
      const many = [...Array.from({ length: 150 }, (_, i) => `x-${i}`), 'r-1']
      expect(await h.adapter.listItemRunStatuses('wf-enrich', many)).toHaveLength(1)
      expect(await h.adapter.listItemRunStatuses('wf-enrich', [])).toEqual([])
    })
  })

  it('pages rows of one moment without gaps or repeats', async () => {
    const at = { createdAt: '2026-10-28T02:00:00.000Z' }
    await h.db.update(h.schema.workflowRuns).set(at)
    await h.db.update(h.schema.deployments).set(at)
    for (const list of [
      (cursor?: string) => h.adapter.listItemRuns('wf-enrich', NOW, { limit: 1, cursor }),
      (cursor?: string) => h.adapter.listItemDeployments('wf-enrich', { limit: 1, cursor }),
    ]) {
      const all: string[] = []
      let cursor: string | undefined
      do {
        const page = await list(cursor)
        all.push(...page.data.map((row) => row.id))
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      expect(all).toEqual([...new Set(all)].sort().reverse())
      expect(all.length).toBeGreaterThan(1)
    }
  })

  it('blocks every version while only locked ones are live', async () => {
    await lock('v-enrich-2')
    const { data } = await h.adapter.listItemVersions('wf-enrich')
    expect(data.map((v) => v.deployBlocked)).toEqual([true, true])
  })

  describe('deployments', () => {
    it('lists the history with its account, and what is live on the first page', async () => {
      await h.db.update(h.schema.deployments).set({ createdBy: 'u-ben' })
      const page = await h.adapter.listItemDeployments('wf-enrich')
      expect(page).toEqual({
        nextCursor: null,
        data: [
          {
            id: 'd-2',
            status: 'success',
            versionId: 'v-enrich-2',
            version: 2,
            connectionId: 'c-seed',
            account: 'Seed account',
            createdAt: '2026-10-22T00:00:00.000Z',
            createdByName: 'Ben Okoro',
            live: true,
            offered: true,
            locked: false,
            accountLocked: false,
          },
          {
            id: 'd-1',
            status: 'success',
            versionId: 'v-enrich-1',
            version: 1,
            connectionId: 'c-seed',
            account: 'Seed account',
            createdAt: '2026-10-21T00:00:00.000Z',
            createdByName: 'Ben Okoro',
            live: false,
            offered: true,
            locked: false,
            accountLocked: false,
          },
        ],
        first: {
          live: [
            {
              accountId: 'c-seed',
              account: 'Seed account',
              version: 2,
              deployedAt: '2026-10-22T00:00:00.000Z',
              deployedByName: 'Ben Okoro',
              dropped: false,
            },
          ],
          headStamp: expect.any(String),
        },
      })
    })

    it('marks a lock on the row’s own version apart from the account’s', async () => {
      await lock('v-enrich-2')
      const page = await h.adapter.listItemDeployments('wf-enrich')
      expect(page.data.map((d) => [d.id, d.locked, d.accountLocked])).toEqual([
        ['d-2', true, true],
        ['d-1', false, true],
      ])
    })

    it('says which accounts the project dropped, and pages without the cards', async () => {
      await h.db.delete(h.schema.projectConnections)
      const first = await h.adapter.listItemDeployments('wf-enrich', { limit: 1 })
      expect(first.data[0]).toMatchObject({ account: 'Seed account', offered: false })
      expect(first.first).toMatchObject({ live: [{ dropped: true }] })
      const next = await h.adapter.listItemDeployments('wf-enrich', {
        limit: 1,
        cursor: first.nextCursor,
      })
      expect(next.data.map((d) => d.id)).toEqual(['d-1'])
      expect(next).not.toHaveProperty('first')
    })

    it('keeps a row whose account and version were deleted', async () => {
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: null, versionId: null })
        .where(eq(h.schema.deployments.id, 'd-1'))
      const page = await h.adapter.listItemDeployments('wf-enrich')
      expect(page.data[1]).toMatchObject({
        id: 'd-1',
        version: 1,
        account: null,
        live: false,
        offered: false,
        locked: false,
        accountLocked: false,
      })
    })

    it('reads a deploy its server left running as failed, with the reason in its details', async () => {
      await deploy({ id: 'd-stale', status: 'deploying', startedAt: T0, cancelledBy: 'u-ben' })
      const page = await h.adapter.listItemDeployments('wf-enrich')
      expect(page.data[0]).toMatchObject({ id: 'd-stale', status: 'failed', live: false })
      const detail = await h.adapter.getItemDeployment('wf-enrich', 'd-stale')
      expect(detail).toMatchObject({
        serviceName: 'worker',
        startedAt: T0,
        cancelledByName: 'Ben Okoro',
      })
      expect(detail?.error).toBeTruthy()
      expect(await h.adapter.getItemDeployment('wf-sync', 'd-stale')).toBeNull()
    })
  })

  it('lists what Take down can stop, newest first, and whether each is locked', async () => {
    await account('c-two', 'Second')
    await deploy({ id: 'd-two', connectionId: 'c-two' })
    await h.db
      .update(h.schema.workflowVersions)
      .set({ locked: 1 })
      .where(eq(h.schema.workflowVersions.id, 'v-enrich-2'))
    expect(await h.adapter.listItemLiveAccounts('wf-enrich')).toEqual([
      {
        accountId: 'c-two',
        account: 'Second',
        versionId: 'v-enrich-1',
        version: 1,
        deployedAt: '2026-10-25T00:00:00.000Z',
        locked: false,
      },
      {
        accountId: 'c-seed',
        account: 'Seed account',
        versionId: 'v-enrich-2',
        version: 2,
        deployedAt: '2026-10-22T00:00:00.000Z',
        locked: true,
      },
    ])
  })

  it('counts what Delete takes with it, and names the accounts running a locked version', async () => {
    expect(await h.adapter.getItemRemoval('wf-enrich', { userId: 'u-ama' })).toEqual({
      versions: 2,
      runs: 3,
      lockedLive: [],
      // Live on the seed account: the delete's own rule, so the dialog refuses what the delete would.
      deployed: true,
      calledBy: { count: 0, first: [] },
    })
    expect(await h.adapter.getItemRemoval('wf-draft', { userId: 'u-ama' })).toMatchObject({
      deployed: false,
    })
    await account('c-two', 'Second')
    await deploy({ id: 'd-two', connectionId: 'c-two' })
    await lock('v-enrich-2')
    expect(await h.adapter.getItemRemoval('wf-enrich', { userId: 'u-ama' })).toEqual({
      versions: 2,
      runs: 3,
      lockedLive: [
        { accountId: 'c-seed', account: 'Seed account', versionId: 'v-enrich-2', version: 2 },
      ],
      deployed: true,
      calledBy: { count: 0, first: [] },
    })
  })
})
