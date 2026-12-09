import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel run that passes vitest's 5s default.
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
import { STALE_DEPLOY_MS } from '../deployment-status.js'

// A deployed workflow's Worker runs on Cloudflare whatever becomes of its rows here. Each of these used to
// go through while it was deployed, and left the Worker running, and billing its account, with nothing
// left that could take it down: the deploy's rows went with the workflow, or lost their account.

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('what a deployed workflow holds back on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    // "Lead enrichment" (wf-enrich, in Sales, in Project 101) is live on Acme's account c-seed.
    await seedDeployAccount(h)
    // Ama runs both organizations, so a move is hers to make.
    await h.adapter.setOrgRole('org-globex', 'u-ama', 'owner')
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const takeDown = () =>
    h.adapter.takeDownDeploymentsOnConnection('wf-enrich', 'c-seed', new Date().toISOString(), null)
  const organizationOf = async (projectId: string) =>
    (await h.adapter.getProjectById(projectId))?.organizationId
  const move = async () => {
    await h.adapter.moveProjectToOrganization('p-101', 'org-acme', 'org-globex', 'u-ama')
    return organizationOf('p-101')
  }

  const ways = [
    ['deleting the workflow', () => h.adapter.deleteWorkflow('wf-enrich'), 'deployed', 'deleted'],
    [
      'deleting its workspace',
      () => h.adapter.deleteWorkspaceUnlessBlocked('ws-sales'),
      false,
      true,
    ],
    ['deleting its project', () => h.adapter.deleteProject('p-101', 'org-acme'), false, true],
    [
      'deleting its account',
      () => h.adapter.deleteConnection('c-seed', 'org-acme'),
      { stillDeployed: 1 },
      { deleted: expect.objectContaining({ id: 'c-seed' }) },
    ],
    ['moving its project to another organization', move, 'org-acme', 'org-globex'],
  ] as const

  it.each(ways)('refuses %s until it is taken down', async (_what, attempt, refused, done) => {
    expect(await attempt()).toEqual(refused)
    expect(await h.adapter.getWorkflowById('wf-enrich')).not.toBeNull()
    expect(await h.count('deployments', "workflow_id = 'wf-enrich'")).toBe(2)
    expect(await takeDown()).toBe(true)
    expect(await attempt()).toEqual(done)
  })

  // New credentials that name another account: a takedown would then look for the Worker there.
  it('refuses a write that may not land while a workflow is deployed with the account, and no other write', async () => {
    const write = (more: { unlessDeployed?: boolean }) =>
      h.adapter.updateConnection('c-seed', { organizationId: 'org-acme', name: 'Renamed', ...more })
    expect(await write({ unlessDeployed: true })).toBeNull()
    expect(await h.adapter.countStillDeployedOnConnection('c-seed')).toBe(1)
    expect((await h.adapter.getProviderConnectionById('c-seed'))?.name).not.toBe('Renamed')
    expect(await write({})).toMatchObject({ name: 'Renamed' })
    await takeDown()
    expect(await h.adapter.countStillDeployedOnConnection('c-seed')).toBe(0)
    expect(await write({ unlessDeployed: true })).toMatchObject({ name: 'Renamed' })
    expect(await h.adapter.countStillDeployedOnConnection('no-such')).toBeNull()
  })

  // Which Cloudflare account holds a workflow's Worker is in the credentials alone.
  it('reads the credentials of the accounts a workflow may be running on, and of no other', async () => {
    const read = () => h.adapter.listCredentialsWhereDeployed('wf-enrich')
    const seeded = (await h.adapter.getProviderConnectionById('c-seed'))!.credentials
    expect(await read()).toEqual([seeded])
    await takeDown()
    expect(await read()).toEqual([])
  })

  it('says how many are still deployed to whoever was refused', async () => {
    expect(await h.adapter.getWorkflowDeleteBlock('wf-enrich')).toBe('deployed')
    expect(await h.adapter.getWorkflowDeleteBlock('wf-draft')).toBe('none')
    expect(await h.adapter.getWorkflowDeleteBlock('wf-nowhere')).toBeNull()
    expect(await h.adapter.getWorkspaceLocks('ws-sales')).toMatchObject({ stillDeployed: 1 })
    expect(await h.adapter.getWorkspaceLocks('ws-ops')).toMatchObject({ stillDeployed: 0 })
    expect(await h.adapter.getProjectLocks('p-101', 'org-acme')).toMatchObject({ stillDeployed: 1 })
    expect(await h.adapter.getProjectLocks('p-202', 'org-acme')).toMatchObject({ stillDeployed: 0 })
    expect(
      await h.adapter.getProjectMoveOutcome('p-101', 'org-acme', 'org-globex', 'u-ama'),
    ).toMatchObject({ stillDeployed: 1 })
  })

  // A deploy that is uploading ends live whatever is deleted under it; one a stopped server left is not.
  it.each([
    ['on its way', 0, 'deployed'],
    ['left running by a server that stopped', STALE_DEPLOY_MS + 60_000, 'deleted'],
  ] as const)('counts a deploy %s: %s', async (_what, ago, outcome) => {
    await takeDown()
    await h.db.insert(h.schema.deployments).values({
      id: 'd-under-way',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      connectionId: 'c-seed',
      serviceName: 'svc',
      status: 'uploading',
      startedAt: new Date(Date.now() - ago).toISOString(),
      createdAt: new Date(Date.now() - ago).toISOString(),
    })
    expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe(outcome)
  })

  // Nothing here can take such a Worker down, so it must not hold its rows for good.
  it('is not held back by a deploy no take down can reach', async () => {
    await h.adapter.createConnection({
      id: 'c-globex',
      organizationId: 'org-globex',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name: 'Globex prod',
      credentials: '{}',
    })
    await h.db
      .update(h.schema.deployments)
      .set({ connectionId: 'c-globex' })
      .where(eq(h.schema.deployments.id, 'd-1'))
    await h.db
      .update(h.schema.deployments)
      .set({ connectionId: null })
      .where(eq(h.schema.deployments.id, 'd-2'))
    // Another organization is told nothing of it: neither that it is there nor what runs on it.
    expect(await h.adapter.deleteConnection('c-seed', 'org-globex')).toBe('missing')
    expect(await h.adapter.deleteConnection('c-seed', 'org-acme')).toMatchObject({
      deleted: { id: 'c-seed' },
    })
    expect(await h.adapter.deleteConnection('c-seed', 'org-acme')).toBe('missing')
    expect(await h.adapter.deleteWorkspaceUnlessBlocked('ws-sales')).toBe(true)
  })
})
