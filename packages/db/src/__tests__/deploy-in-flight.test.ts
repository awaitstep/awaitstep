import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { and, eq, inArray } from 'drizzle-orm'
import { STALE_DEPLOY_MS } from '../deployment-status.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// One deploy of a workflow at a time: a second `start` while one is in flight
// answers busy with the running deploy's id, and the running deploy is read
// for the page in one statement.

const FAR_PAST = '2000-01-01T00:00:00.000Z'

interface StartArgs {
  workflowId?: string
  versionId?: string
  versionNumber?: number
  connectionId?: string
  createdBy?: string
  staleBefore?: string
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('one deploy at a time on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  function start(id: string, over: StartArgs = {}) {
    return h.adapter.startDeployment(
      {
        id,
        workflowId: over.workflowId ?? 'wf-enrich',
        versionId: over.versionId ?? 'v-enrich-2',
        versionNumber: over.versionNumber ?? 2,
        connectionId: over.connectionId ?? 'c-a',
        createdBy: over.createdBy ?? 'u-ben',
      },
      over.staleBefore ?? FAR_PAST,
    )
  }

  async function inFlightIds(workflowId = 'wf-enrich'): Promise<string[]> {
    const d = h.schema.deployments
    const rows = await h.db
      .select({ id: d.id })
      .from(d)
      .where(
        and(
          eq(d.workflowId, workflowId),
          inArray(d.status, ['deploying', 'uploading', 'cancelling']),
        ),
      )
      .orderBy(d.id)
    return rows.map((r) => r.id as string)
  }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await h.adapter.createConnection({
      id: 'c-a',
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name: 'Account A',
      credentials: '{}',
    })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('refuses a second deploy while one is in flight, naming the running one', async () => {
    expect(await start('d-run')).toEqual({ busy: null })
    expect(await start('d-second')).toEqual({ busy: { deploymentId: 'd-run' } })
    expect(await inFlightIds()).toEqual(['d-run'])
  })

  it('lets a different workflow deploy while one is in flight', async () => {
    await start('d-run')
    expect(
      await start('d-sync', { workflowId: 'wf-sync', versionId: 'v-sync-1', versionNumber: 1 }),
    ).toEqual({
      busy: null,
    })
  })

  it('lets a deploy go ahead once the running one settled', async () => {
    await start('d-run')
    await h.adapter.settleDeployment('d-run', { status: 'success', serviceName: 's' })
    expect(await start('d-next')).toEqual({ busy: null })
    expect(await inFlightIds()).toEqual(['d-next'])
  })

  it('settles a stale in-flight row as interrupted and goes ahead', async () => {
    const d = h.schema.deployments
    const old = new Date(Date.now() - STALE_DEPLOY_MS - 60_000).toISOString()
    await h.db.insert(d).values({
      id: 'd-stale',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-1',
      versionNumber: 1,
      connectionId: 'c-a',
      serviceName: '',
      status: 'deploying',
      startedAt: old,
      createdAt: old,
    })
    expect(
      await start('d-new', { staleBefore: new Date(Date.now() - STALE_DEPLOY_MS).toISOString() }),
    ).toEqual({ busy: null })
    expect(await inFlightIds()).toEqual(['d-new'])
    const rows = await h.db
      .select({ id: d.id, status: d.status })
      .from(d)
      .where(eq(d.id, 'd-stale'))
    expect(rows[0]).toMatchObject({ id: 'd-stale', status: 'failed' })
  })

  it('settles an orphan running row with no started_at and goes ahead', async () => {
    const d = h.schema.deployments
    await h.db.insert(d).values({
      id: 'd-orphan',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-1',
      versionNumber: 1,
      connectionId: 'c-a',
      serviceName: '',
      status: 'deploying',
      startedAt: null,
      createdAt: '2026-10-01T00:00:00.000Z',
    })
    expect(await start('d-new')).toEqual({ busy: null })
    expect(await inFlightIds()).toEqual(['d-new'])
    const rows = await h.db
      .select({ id: d.id, status: d.status })
      .from(d)
      .where(eq(d.id, 'd-orphan'))
    expect(rows[0]).toMatchObject({ id: 'd-orphan', status: 'failed' })
  })

  it('stores the class a settled deploy exports, for the workflows that call it', async () => {
    await start('d-run')
    await h.adapter.settleDeployment('d-run', {
      status: 'success',
      serviceName: 'awaitstep-wf-enrich',
      deployedName: 'awaitstep-wf-enrich',
      entryClass: 'LeadEnrichment',
    })
    const d = h.schema.deployments
    const [row] = await h.db.select({ entryClass: d.entryClass }).from(d).where(eq(d.id, 'd-run'))
    expect(row).toEqual({ entryClass: 'LeadEnrichment' })
  })

  it('throws a unique violation no running deploy explains, rather than answering busy', async () => {
    await start('d-run')
    await h.adapter.settleDeployment('d-run', { status: 'success', serviceName: 's' })
    // The same id again: a primary-key clash, with nothing in flight.
    await expect(start('d-run')).rejects.toThrow()
    expect(await inFlightIds()).toEqual([])
  })

  it('goes ahead when the deploy that refused it settled before its id was read', async () => {
    await start('d-run')
    // The running deploy settles between the refused insert and the read of its id.
    const deployments = (h.adapter as unknown as { _deployments: object })._deployments as {
      runningId: (workflowId: string) => Promise<string | null>
    }
    const read = deployments.runningId.bind(deployments)
    vi.spyOn(deployments, 'runningId').mockImplementationOnce(async (workflowId) => {
      await h.adapter.settleDeployment('d-run', { status: 'success', serviceName: 's' })
      return read(workflowId)
    })
    expect(await start('d-second')).toEqual({ busy: null })
    expect(await inFlightIds()).toEqual(['d-second'])
  })

  describe('readDeploymentInFlight', () => {
    it('is null when nothing is running', async () => {
      expect(await h.adapter.readDeploymentInFlight('wf-enrich')).toBeNull()
    })

    it('returns the running deploy’s version, account, who started it and when', async () => {
      await start('d-run')
      const row = await h.adapter.readDeploymentInFlight('wf-enrich')
      expect(row).toMatchObject({
        deploymentId: 'd-run',
        status: 'deploying',
        version: 2,
        accountName: 'Account A',
        startedByName: 'Ben Okoro',
      })
      expect(row?.startedAt).toBeTruthy()
    })

    it('is null for a row left running past the stale window', async () => {
      const d = h.schema.deployments
      const old = new Date(Date.now() - STALE_DEPLOY_MS - 60_000).toISOString()
      await h.db.insert(d).values({
        id: 'd-stale',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-1',
        versionNumber: 1,
        connectionId: 'c-a',
        serviceName: '',
        status: 'deploying',
        startedAt: old,
        createdAt: old,
      })
      expect(await h.adapter.readDeploymentInFlight('wf-enrich')).toBeNull()
    })

    it('does not name another organisation’s account', async () => {
      await h.adapter.createConnection({
        id: 'c-globex',
        organizationId: 'org-globex',
        createdBy: 'u-cleo',
        provider: 'cloudflare',
        name: 'Globex account',
        credentials: '{}',
      })
      await start('d-run', { connectionId: 'c-globex' })
      const row = await h.adapter.readDeploymentInFlight('wf-enrich')
      expect(row?.deploymentId).toBe('d-run')
      expect(row?.accountName).toBeNull()
    })
  })
})

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
])('two concurrent deploys on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await h.adapter.createConnection({
      id: 'c-a',
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name: 'Account A',
      credentials: '{}',
    })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('produce exactly one deployment row; the other gets busy', async () => {
    const base = {
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      connectionId: 'c-a',
    }
    const [a, b] = await Promise.all([
      h.adapter.startDeployment({ id: 'd-a', ...base }, FAR_PAST),
      h.adapter.startDeployment({ id: 'd-b', ...base }, FAR_PAST),
    ])
    const results = [a, b]
    expect(results.filter((r) => r.busy === null)).toHaveLength(1)
    expect(results.filter((r) => r.busy !== null)).toHaveLength(1)
    const d = h.schema.deployments
    const rows = await h.db
      .select({ id: d.id })
      .from(d)
      .where(
        and(
          eq(d.workflowId, 'wf-enrich'),
          inArray(d.status, ['deploying', 'uploading', 'cancelling']),
        ),
      )
    expect(rows).toHaveLength(1)
  })
})
