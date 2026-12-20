import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel run that passes vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { desc, eq } from 'drizzle-orm'
import { atomicallyReturningUnless } from '../adapters/atomic.js'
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
      { stillDeployed: 1, names: ['Lead enrichment'], locked: false },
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

  // sc-647: an account whose token can't be fixed. Deleting it anyway records what ran there as down
  // and leaves the Workers, in the delete's own unit, so nothing deployed loses its account unrecorded.
  it('deletes an account anyway, recording its live deploys as down and naming the workers left', async () => {
    const live = await h.db
      .select({ id: h.schema.deployments.id })
      .from(h.schema.deployments)
      .where(eq(h.schema.deployments.status, 'success'))
    const outcome = await h.adapter.deleteConnection('c-seed', 'org-acme', {
      leaveRunning: { takenDownBy: 'u-ama' },
    })
    expect(outcome).toEqual({
      deleted: expect.objectContaining({ id: 'c-seed' }),
      left: [
        {
          workflowId: 'wf-enrich',
          name: 'Lead enrichment',
          projectId: 'p-101',
          workspaceId: 'ws-sales',
          // Its newest deploy there names the Worker.
          version: 2,
          worker: 'd-2',
        },
      ],
    })
    expect(await h.count('connections', "id = 'c-seed'")).toBe(0)
    expect(await h.count('deployments', "status = 'success'")).toBe(0)
    expect(await h.count('deployments', "status = 'taken_down' and taken_down_by = 'u-ama'")).toBe(
      live.length,
    )
    expect(await h.adapter.getWorkflowDeleteBlock('wf-enrich')).toBe('none')
  })

  it('won’t delete an account anyway while a deploy is on its way there, nor in another organization', async () => {
    await h.db.insert(h.schema.deployments).values({
      id: 'd-under-way',
      workflowId: 'wf-enrich',
      versionId: 'v-enrich-2',
      versionNumber: 2,
      connectionId: 'c-seed',
      serviceName: 'svc',
      status: 'uploading',
      startedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    })
    const anyway = { leaveRunning: { takenDownBy: 'u-ama' } }
    expect(await h.adapter.deleteConnection('c-seed', 'org-globex', anyway)).toBe('missing')
    expect(await h.adapter.deleteConnection('c-seed', 'org-acme', anyway)).toEqual({
      stillDeployed: 1,
      names: ['Lead enrichment'],
      locked: false,
    })
    expect(await h.count('connections', "id = 'c-seed'")).toBe(1)
    expect(await h.count('deployments', "status = 'taken_down'")).toBe(0)
  })

  // A lock is lifted by unlocking, as for Remove here: deleting anyway would record it as down unseen.
  it('won’t delete an account anyway while a locked version is live on it', async () => {
    const [live] = await h.db
      .select({ versionId: h.schema.deployments.versionId })
      .from(h.schema.deployments)
      .where(eq(h.schema.deployments.status, 'success'))
      .orderBy(desc(h.schema.deployments.createdAt))
      .limit(1)
    await h.db
      .update(h.schema.workflowVersions)
      .set({ locked: 1 })
      .where(eq(h.schema.workflowVersions.id, live!.versionId!))
    expect(
      await h.adapter.deleteConnection('c-seed', 'org-acme', {
        leaveRunning: { takenDownBy: 'u-ama' },
      }),
    ).toEqual({ stillDeployed: 1, names: ['Lead enrichment'], locked: true })
    expect(await h.count('connections', "id = 'c-seed'")).toBe(1)
    expect(await h.count('deployments', "status = 'taken_down'")).toBe(0)
  })

  // Deleting a connection records only its own deploys as down: a lock reached through another connection
  // to the account, or another organization's on it, is not this delete's to hold back.
  it('holds a delete anyway back only by a lock on that connection’s own deploys', async () => {
    await h.db.update(h.schema.connections).set({ accountId: 'acct-x' })
    await h.adapter.createConnection({
      id: 'c-sibling',
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name: 'Sibling',
      credentials: '{}',
      facts: { accountSuffix: 'ct-x', accountId: 'acct-x', authKind: 'api-token', canDeploy: true },
    })
    const [version] = await h.db
      .select({ id: h.schema.workflowVersions.id })
      .from(h.schema.workflowVersions)
      .where(eq(h.schema.workflowVersions.workflowId, 'wf-enrich'))
      .limit(1)
    await h.db
      .update(h.schema.workflowVersions)
      .set({ locked: 1 })
      .where(eq(h.schema.workflowVersions.id, version!.id))
    await h.db.insert(h.schema.deployments).values({
      id: 'd-sibling',
      workflowId: 'wf-enrich',
      versionId: version!.id,
      versionNumber: 1,
      connectionId: 'c-sibling',
      serviceName: 'svc',
      status: 'success',
      createdAt: '2020-01-01T00:00:00.000Z',
    })
    // c-seed's own live deploys carry other versions, unlocked: the sibling's lock doesn't hold them.
    await h.db
      .update(h.schema.deployments)
      .set({ versionId: null })
      .where(eq(h.schema.deployments.connectionId, 'c-seed'))
    const outcome = await h.adapter.deleteConnection('c-seed', 'org-acme', {
      leaveRunning: { takenDownBy: 'u-ama' },
    })
    expect(outcome).toMatchObject({ deleted: expect.objectContaining({ id: 'c-seed' }) })
    expect(await h.count('deployments', "id = 'd-sibling' and status = 'success'")).toBe(1)
  })

  // Postgres runs the unit's statements one by one: a deploy that lands between the update and the delete
  // holds the delete back, and the update must go with it. A batch (D1) has nothing between them.
  it('undoes a unit whose later statement found nothing, where statements can be interleaved', async () => {
    const outcome = await atomicallyReturningUnless<Record<string, unknown>>(
      h.db,
      (tx) => [
        tx
          .update(h.schema.connections)
          .set({ name: 'Renamed' })
          .where(eq(h.schema.connections.id, 'c-seed'))
          .returning({ id: h.schema.connections.id }),
        tx
          .delete(h.schema.connections)
          .where(eq(h.schema.connections.id, 'no-such'))
          .returning({ id: h.schema.connections.id }),
      ],
      (results) => (results[1] ?? []).length === 0,
    )
    const name = (await h.adapter.getProviderConnectionById('c-seed'))?.name
    if (_name === 'd1') {
      expect(outcome).not.toBeNull()
      expect(name).toBe('Renamed')
    } else {
      expect(outcome).toBeNull()
      expect(name).toBe('Seed account')
    }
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
