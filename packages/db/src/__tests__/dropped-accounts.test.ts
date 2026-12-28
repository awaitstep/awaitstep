import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// An account taken from a project while a workflow is live on it. wf-enrich is live on two of the
// organization's accounts: c-seed (d-1, d-2), and c-two, whose deploy is the newest. Project 101 is
// left with c-seed only.
describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('a workflow live on an account its project no longer uses, on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedDeployAccount(h)
    await h.db.insert(h.schema.connections).values({
      id: 'c-two',
      organizationId: 'org-acme',
      provider: 'cloudflare',
      name: 'Second account',
      credentials: '{}',
      createdBy: 'u-ama',
      createdAt: T0,
      updatedAt: T0,
    })
    await h.db.insert(h.schema.deployments).values({
      id: 'd-two',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      connectionId: 'c-two',
      serviceName: 'svc',
      deployedName: 'awaitstep-wf-enrich',
      serviceUrl: 'https://two.example.com',
      status: 'success',
      createdAt: '2026-11-01T00:00:00.000Z',
    })
    await use('c-seed')
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  function use(connectionId: string) {
    return h.db
      .insert(h.schema.projectConnections)
      .values({ projectId: 'p-101', connectionId, createdAt: T0 })
  }

  it('answers it as dropped when it is named, without credentials or its URL', async () => {
    expect(
      await h.adapter.getConnectionDeployedWith('c-two', 'org-acme', 'wf-enrich'),
    ).toMatchObject({ id: 'c-two', dropped: true, credentials: '' })
    expect(await h.adapter.getLiveService('c-two', 'org-acme', 'wf-enrich')).toMatchObject({
      dropped: true,
      serviceUrl: null,
    })
    expect(await h.adapter.getLiveAccount('c-two', 'org-acme', 'wf-enrich')).toBeNull()
    const kept = await h.adapter.getConnectionDeployedWith('c-seed', 'org-acme', 'wf-enrich')
    expect(kept).toMatchObject({ id: 'c-seed', credentials: '{}' })
    expect(kept).not.toHaveProperty('dropped')
  })

  it('goes to the newest deploy on an account the project uses when none is named', async () => {
    const picked = async () => [
      (await h.adapter.getConnectionDeployedWith(null, 'org-acme', 'wf-enrich'))?.id,
      (await h.adapter.getLiveService(null, 'org-acme', 'wf-enrich'))?.connectionId,
      (await h.adapter.getLiveAccount(null, 'org-acme', 'wf-enrich'))?.id,
    ]
    expect(await picked()).toEqual(['c-seed', 'c-seed', 'c-seed'])
    await use('c-two')
    expect(await picked()).toEqual(['c-two', 'c-two', 'c-two'])
    await h.db.delete(h.schema.projectConnections)
    expect(await picked()).toEqual([undefined, undefined, undefined])
  })

  it('counts an account that was restricted to other projects as no longer used', async () => {
    await use('c-two')
    await h.db
      .update(h.schema.connections)
      .set({ allProjects: false })
      .where(eq(h.schema.connections.id, 'c-two'))
    expect(
      await h.adapter.getConnectionDeployedWith('c-two', 'org-acme', 'wf-enrich'),
    ).toMatchObject({ dropped: true })
  })

  it('gives run control no account to act on there', async () => {
    await h.adapter.createRun({
      id: 'run-two',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      connectionId: 'c-two',
      instanceId: 'i-two',
      status: 'running',
    })
    expect(await h.adapter.getRunControl('run-two', 'wf-enrich', 'org-acme')).toMatchObject({
      connection: null,
      dropped: true,
    })
    await use('c-two')
    const kept = await h.adapter.getRunControl('run-two', 'wf-enrich', 'org-acme')
    expect(kept?.connection?.id).toBe('c-two')
    expect(kept).not.toHaveProperty('dropped')
  })

  it('can still be taken down there', async () => {
    expect(await h.adapter.getTakedownTarget('c-two', 'org-acme', 'wf-enrich')).toMatchObject({
      id: 'c-two',
      credentials: '{}',
    })
    const live = await h.adapter.listItemLiveAccounts('wf-enrich')
    expect(live.map((l) => l.accountId)).toEqual(['c-two', 'c-seed'])
  })

  it('is not offered to a run or a call, and is still listed when asked for', async () => {
    const ids = async (options?: { dropped?: boolean }) =>
      (await h.adapter.listItemRunTargets('wf-enrich', options)).map((t) => t.accountId)
    expect(await ids()).toEqual(['c-seed'])
    expect(await ids({ dropped: true })).toEqual(['c-two', 'c-seed'])
  })

  it('judges a function’s page on the accounts the project uses, and still says it is live', async () => {
    const page = async () => {
      const head = await h.adapter.getItemHead('wf-enrich')
      const overview = await h.adapter.getItemOverview('wf-enrich', new Date())
      return {
        live: head?.live?.version,
        dropped: [head?.dropped, overview?.dropped],
        httpOff: head?.httpOff,
        noUrl: head?.noUrl,
        calledAt: overview?.callTarget?.serviceUrl,
      }
    }
    await h.db
      .update(h.schema.workflows)
      .set({ kind: 'script' })
      .where(eq(h.schema.workflows.id, 'wf-enrich'))
    await h.db
      .update(h.schema.deployments)
      .set({ serviceUrl: 'https://seed.example.com' })
      .where(eq(h.schema.deployments.connectionId, 'c-seed'))
    const kept = { live: 2, dropped: [false, false], httpOff: false, noUrl: false }
    expect(await page()).toEqual({ ...kept, calledAt: 'https://seed.example.com' })
    // The removed account has a URL and answers; the one the project uses does neither.
    await h.db
      .update(h.schema.deployments)
      .set({ serviceUrl: null, versionId: 'v-enrich-1' })
      .where(eq(h.schema.deployments.connectionId, 'c-seed'))
    await h.db
      .update(h.schema.workflowVersions)
      .set({ ir: JSON.stringify({ trigger: { inputs: [], schedules: [{ cron: '0 9 * * *' }] } }) })
      .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
    expect(await page()).toEqual({ ...kept, httpOff: true, noUrl: true, calledAt: null })
    // Left on no account of the project's: that is the reason, whatever its versions and URLs say.
    await h.db.delete(h.schema.projectConnections)
    expect(await page()).toEqual({ ...kept, dropped: [true, true], calledAt: undefined })
  })

  it('counts what is live on an account before it is removed, naming what the viewer can open', async () => {
    const removal = (id: string, viewer = 'u-ama') =>
      h.adapter.getAccountRemoval('p-101', id, viewer)
    expect((await removal('c-two')).live).toEqual({
      count: 1,
      first: [{ id: 'wf-enrich', name: 'Lead enrichment', workspaceSlug: 'sales' }],
    })
    // Counted for someone who can't open it, never named.
    expect((await removal('c-two', 'u-nobody')).live).toEqual({ count: 1, first: [] })
    await h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-two', T1, 'u-ama')
    expect((await removal('c-two')).live).toEqual({ count: 0, first: [] })
  })
})

const T1 = '2026-12-01T00:00:00.000Z'
