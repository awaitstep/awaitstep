import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every test opens its own Postgres; under a parallel `pnpm test` that can run
// past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { eq } from 'drizzle-orm'
import type { ConnectionWrite, ExpiringConnectionsCheck } from '../types.js'
import { DrizzleDatabaseAdapter } from '../adapters/index.js'
import {
  type Harness,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// Connections (B9) on every driver, over the shared seed — Acme (Ama owner,
// Ben admin) with Project 101 (Sales, Ops) and Project 202 — plus Dan, a
// member who admins Sales (sees Project 101 only), and Fay, a member with no
// grant (sees no project).

const NOW = '2026-10-30T12:00:00.000Z'
const CREDS = JSON.stringify({ accountId: 'a'.repeat(32), apiToken: 'tok' })
// What a route works out of them and stores beside them.
const FACTS = {
  accountSuffix: 'aaaa',
  accountId: 'acct-aaaa',
  authKind: 'api-token',
  canDeploy: true,
} as const
/** What a list shows of them: the whole account id stays with the rules that compare accounts. */
const { accountId: _accountId, ...LISTED } = FACTS

function write(over: Partial<ConnectionWrite & { id: string; createdBy: string }> = {}) {
  return {
    id: 'c-1',
    organizationId: 'org-acme',
    createdBy: 'u-ben',
    provider: 'cloudflare',
    name: 'Acme production',
    credentials: CREDS,
    facts: FACTS,
    ...over,
  }
}

async function addMembers(h: Harness) {
  const s = h.schema
  const at = { createdAt: T0, updatedAt: T0 }
  await h.db.insert(s.user).values([
    { id: 'u-dan', name: 'Dan Ito', email: 'dan@acme.test', emailVerified: true, ...at },
    { id: 'u-fay', name: 'Fay Moss', email: 'fay@acme.test', emailVerified: true, ...at },
  ])
  await h.db.insert(s.member).values([
    { id: 'm-dan', userId: 'u-dan', organizationId: 'org-acme', role: 'member', createdAt: T0 },
    { id: 'm-fay', userId: 'u-fay', organizationId: 'org-acme', role: 'member', createdAt: T0 },
  ])
  await h.db.insert(s.workspaceMembers).values([
    {
      workspaceId: 'ws-sales',
      userId: 'u-dan',
      role: 'admin',
      createdBy: 'u-ama',
      createdAt: T0,
    },
  ])
}

/**
 * The project has the account as one of its own (23a), as the migration
 * added every serving account: a deploy's check then turns on serving alone.
 */
async function addToProjects(h: Harness, projectIds = ['p-101', 'p-202'], connectionId = 'c-1') {
  await h.db
    .insert(h.schema.projectConnections)
    .values(projectIds.map((projectId) => ({ projectId, connectionId, createdAt: T0 })))
}

function expiring(over: Partial<ExpiringConnectionsCheck> = {}): ExpiringConnectionsCheck {
  return {
    idPrefix: 'ntf_tok_a',
    event: 'connection.token_expiring',
    kind: 'expiry',
    needsAction: true,
    now: NOW,
    warnBefore: '2026-11-06T12:00:00.000Z',
    lastWarnBefore: '2026-10-31T12:00:00.000Z',
    ...over,
  }
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('connections on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await addMembers(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  describe('which projects a connection serves', () => {
    it.each([
      ['by default', {}, true, true],
      [
        'only the listed projects when narrowed',
        { allProjects: false, projectIds: ['p-101'] },
        true,
        false,
      ],
      ['nothing when narrowed to no project', { allProjects: false, projectIds: [] }, false, false],
    ])('serves %s', async (_label, over, serves101, serves202) => {
      const created = await h.adapter.createConnection(write(over))
      expect(created?.tokenStatus).toBe('unchecked')
      await addToProjects(h)
      const found101 = await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-101', 'wf-sync')
      const found202 = await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-202', 'wf-sync')
      expect(found101?.covered).toBe(serves101)
      expect(found202?.covered).toBe(serves202)
      if (serves101) expect(found101?.connection.credentials).toBe(CREDS)
    })

    it('writes nothing when a project is another organization’s', async () => {
      expect(
        await h.adapter.createConnection(
          write({ allProjects: false, projectIds: ['p-101', 'p-g'] }),
        ),
      ).toBeNull()
      expect(await h.count('connections')).toBe(0)
      expect(await h.count('connection_projects')).toBe(0)
    })

    it('is no project’s account until the project adds it, however widely it serves', async () => {
      await h.adapter.createConnection(write())
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-101', 'wf-sync'))?.covered,
      ).toBe(false)
      await addToProjects(h, ['p-101'])
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-101', 'wf-sync'))?.covered,
      ).toBe(true)
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-202', 'wf-sync'))?.covered,
      ).toBe(false)
    })

    it('reads nothing for another organization', async () => {
      await h.adapter.createConnection(write())
      expect(
        await h.adapter.getConnectionForDeploy('c-1', 'org-globex', 'p-g', 'wf-sync'),
      ).toBeNull()
    })

    it('replaces the list as one unit, and refuses a foreign project without changing it', async () => {
      await h.adapter.createConnection(write({ allProjects: false, projectIds: ['p-101'] }))
      await addToProjects(h)
      expect(
        await h.adapter.updateConnection('c-1', {
          organizationId: 'org-acme',
          projectIds: ['p-202', 'p-g'],
        }),
      ).toBeNull()
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-101', 'wf-sync'))?.covered,
      ).toBe(true)
      // Nothing of the refused list was written: p-202 isn't served and the list is as it was.
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-202', 'wf-sync'))?.covered,
      ).toBe(false)
      expect(await h.count('connection_projects')).toBe(1)

      const updated = await h.adapter.updateConnection('c-1', {
        organizationId: 'org-acme',
        projectIds: ['p-202'],
      })
      expect(updated).toMatchObject({
        id: 'c-1',
        allProjects: false,
        projects: [{ id: 'p-202', name: 'Project 202', slug: 'project-202' }],
      })
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-101', 'wf-sync'))?.covered,
      ).toBe(false)
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-202', 'wf-sync'))?.covered,
      ).toBe(true)

      await h.adapter.updateConnection('c-1', { organizationId: 'org-acme', allProjects: true })
      expect(await h.count('connection_projects')).toBe(0)
      expect(
        (await h.adapter.getConnectionForDeploy('c-1', 'org-acme', 'p-101', 'wf-sync'))?.covered,
      ).toBe(true)
    })

    it('reads where one sits for its own organization only, and never its credentials', async () => {
      await h.adapter.createConnection(write())
      const place = await h.adapter.getConnectionPlace('c-1', 'org-acme')
      expect(place).toEqual({
        id: 'c-1',
        provider: 'cloudflare',
        name: 'Acme production',
        projectId: null,
        updatedAt: expect.any(String),
      })
      expect(await h.adapter.getConnectionPlace('c-1', 'org-globex')).toBeNull()
      expect(await h.adapter.getProviderConnectionById('c-1', 'org-globex')).toBeNull()
    })

    it('leaves a connection of a provider the caller excepts as it is', async () => {
      await h.adapter.createConnection(write())
      expect(
        await h.adapter.updateConnection('c-1', {
          organizationId: 'org-acme',
          name: 'Renamed',
          exceptProviders: ['cloudflare'],
        }),
      ).toBeNull()
      expect((await h.adapter.getProviderConnectionById('c-1'))?.name).toBe('Acme production')
      expect(
        await h.adapter.updateConnection('c-1', {
          organizationId: 'org-acme',
          name: 'Renamed',
          exceptProviders: ['managed'],
        }),
      ).toMatchObject({ name: 'Renamed' })
    })

    it('deletes only one of the organization’s own, never a project’s account', async () => {
      await h.adapter.createConnection(write())
      await h.adapter.createProjectConnection({
        id: 'c-own',
        projectId: 'p-101',
        organizationId: 'org-acme',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name: 'Own',
        credentials: CREDS,
        makeDefault: true,
      })
      expect(await h.adapter.deleteConnection('c-own', 'org-acme')).toBe('missing')
      expect(await h.adapter.deleteConnection('c-1', 'org-globex')).toBe('missing')
      expect(await h.count('connections')).toBe(2)
      expect(await h.adapter.deleteConnection('c-1', 'org-acme')).toMatchObject({
        deleted: { id: 'c-1' },
      })
      expect(await h.adapter.deleteConnection('c-1', 'org-acme')).toBe('missing')
      expect(await h.count('connections', "id = 'c-own'")).toBe(1)
    })

    it('changes nothing of another organization’s connection, its name or its projects', async () => {
      await h.adapter.createConnection(write({ allProjects: false, projectIds: ['p-101'] }))
      expect(
        await h.adapter.updateConnection('c-1', {
          organizationId: 'org-globex',
          name: 'Taken',
          projectIds: ['p-g'],
        }),
      ).toBeNull()
      expect((await h.adapter.getProviderConnectionById('c-1'))?.name).toBe('Acme production')
      expect(await h.count('connection_projects')).toBe(1)
      expect((await h.adapter.listConnections('org-acme')).data[0]).toMatchObject({
        projects: [{ id: 'p-101' }],
        hiddenProjects: 0,
      })
    })

    it('answers a write with the row as the list shows it, for the reader', async () => {
      const created = await h.adapter.createConnection(
        write({
          allProjects: false,
          projectIds: ['p-101', 'p-202'],
          visibleTo: { userId: 'u-dan' },
        }),
      )
      expect(created).toMatchObject({
        id: 'c-1',
        createdByName: 'Ben Okoro',
        projects: [{ id: 'p-101' }],
        hiddenProjects: 1,
        deployments: { count: 0, lastAt: null },
        ...LISTED,
      })
      expect(created).not.toHaveProperty('credentials')
      const renamed = await h.adapter.updateConnection('c-1', {
        organizationId: 'org-acme',
        name: 'Prod',
        visibleTo: 'all',
      })
      expect(renamed).toMatchObject({ name: 'Prod', hiddenProjects: 0, projects: [{}, {}] })
    })

    it('drops a deleted project from the list', async () => {
      await h.adapter.createConnection(write({ allProjects: false, projectIds: ['p-202'] }))
      await h.db.delete(h.schema.projects).where(eq(h.schema.projects.id, 'p-202'))
      expect(await h.count('connection_projects')).toBe(0)
    })
  })

  describe('what Deploy’s settings read', () => {
    it('answers the provider, coverage and the workflow’s stored config in one read', async () => {
      await h.adapter.createConnection(write())
      await addToProjects(h, ['p-101'])
      await h.adapter.upsertDeploymentConfig({
        id: 'dc-1',
        workflowId: 'wf-enrich',
        connectionId: 'c-1',
        provider: 'cloudflare',
        config: '{"cronTriggers":["0 * * * *"]}',
      })
      const route = '{"route":{"pattern":"a.com/*","zoneName":"a.com"}}'
      await h.db
        .update(h.schema.workflows)
        .set({ deployConfig: route })
        .where(eq(h.schema.workflows.id, 'wf-sync'))
      expect(await h.adapter.getDeployConfigFor('c-1', 'org-acme', 'p-101', 'wf-enrich')).toEqual({
        provider: 'cloudflare',
        name: 'Acme production',
        covered: true,
        config: '{"cronTriggers":["0 * * * *"]}',
        // Another workflow's legacy route is its own.
        legacy: null,
      })
      // Another workflow has none stored, only its legacy route; another project isn't served.
      expect(await h.adapter.getDeployConfigFor('c-1', 'org-acme', 'p-101', 'wf-sync')).toEqual({
        provider: 'cloudflare',
        name: 'Acme production',
        covered: true,
        config: null,
        legacy: route,
      })
      expect(
        (await h.adapter.getDeployConfigFor('c-1', 'org-acme', 'p-202', 'wf-enrich'))?.covered,
      ).toBe(false)
    })

    it('tells whether a workflow still has schedules in its deploy settings', async () => {
      await h.adapter.createConnection(write())
      await h.adapter.upsertDeploymentConfig({
        id: 'dc-1',
        workflowId: 'wf-enrich',
        connectionId: 'c-1',
        provider: 'cloudflare',
        config: '{"cronTriggers":["0 * * * *"]}',
      })
      await h.adapter.upsertDeploymentConfig({
        id: 'dc-2',
        workflowId: 'wf-sync',
        connectionId: 'c-1',
        provider: 'cloudflare',
        config: '{"cronTriggers":[],"workersDev":true}',
      })
      expect(await h.adapter.hasDeploySettingList('wf-enrich', ['cronTriggers'])).toBe(true)
      expect(await h.adapter.hasDeploySettingList('wf-sync', ['cronTriggers'])).toBe(false)
      expect(await h.adapter.hasDeploySettingList('wf-sync', ['workersDev'])).toBe(false)
      expect(await h.adapter.hasDeploySettingList('wf-none', ['cronTriggers'])).toBe(false)
      // Any one of several keys is enough; none asked for is none found.
      expect(await h.adapter.hasDeploySettingList('wf-enrich', ['other', 'cronTriggers'])).toBe(
        true,
      )
      expect(await h.adapter.hasDeploySettingList('wf-sync', ['workersDev', 'cronTriggers'])).toBe(
        false,
      )
      expect(await h.adapter.hasDeploySettingList('wf-enrich', [])).toBe(false)
    })

    it('reads nothing for another organization', async () => {
      await h.adapter.createConnection(write())
      expect(await h.adapter.getDeployConfigFor('c-1', 'org-globex', 'p-g', 'wf-g')).toBeNull()
    })
  })

  describe('what a trigger may use', () => {
    it('answers only a connection the workflow was deployed with, successfully', async () => {
      await h.adapter.createConnection(write())
      await addToProjects(h)
      await h.adapter.createConnection(write({ id: 'c-2' }))
      await addToProjects(h, ['p-101'], 'c-2')
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-2' })
        .where(eq(h.schema.deployments.id, 'd-3'))
      expect(
        (await h.adapter.getConnectionDeployedWith('c-1', 'org-acme', 'wf-enrich'))?.credentials,
      ).toBe(CREDS)
      // Deployed elsewhere, never with c-2.
      expect(await h.adapter.getConnectionDeployedWith('c-2', 'org-acme', 'wf-enrich')).toBeNull()
      // wf-sync's only deployment with c-2 failed.
      expect(await h.adapter.getConnectionDeployedWith('c-2', 'org-acme', 'wf-sync')).toBeNull()
      expect(await h.adapter.getConnectionDeployedWith('c-1', 'org-globex', 'wf-enrich')).toBeNull()

      // A key's probe and a take down read by the same rule: the probe two fields, no credentials.
      expect(await h.adapter.getLiveAccount('c-1', 'org-acme', 'wf-enrich')).toEqual({
        id: 'c-1',
        provider: 'cloudflare',
      })
      expect((await h.adapter.getTakedownTarget('c-1', 'org-acme', 'wf-enrich'))?.credentials).toBe(
        CREDS,
      )
      for (const [id, org, workflow] of [
        ['c-2', 'org-acme', 'wf-enrich'],
        ['c-2', 'org-acme', 'wf-sync'],
        ['c-1', 'org-globex', 'wf-enrich'],
      ] as const) {
        expect(await h.adapter.getLiveAccount(id, org, workflow)).toBeNull()
        expect(await h.adapter.getTakedownTarget(id, org, workflow)).toBeNull()
      }
    })

    it('names the version and the name of the newest successful deploy on that account', async () => {
      await h.adapter.createConnection(write())
      await h.adapter.createConnection(
        write({ id: 'c-2', facts: { ...FACTS, accountId: 'another-account' } }),
      )
      // d-1 (v1) and d-2 (v2) on c-1; then v1 again on c-2, and a newer failed v1 on c-1.
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1', deployedName: 'Lead enrichment' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.db.insert(h.schema.deployments).values([
        {
          id: 'd-4',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-1',
          connectionId: 'c-2',
          serviceName: 'svc',
          status: 'success',
          createdAt: '2026-10-23T00:00:00.000Z',
        },
        {
          id: 'd-5',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-1',
          connectionId: 'c-1',
          serviceName: 'svc',
          status: 'failed',
          createdAt: '2026-10-24T00:00:00.000Z',
        },
      ])
      const on = async (id: string) =>
        (await h.adapter.getConnectionDeployedWith(id, 'org-acme', 'wf-enrich'))?.deployedVersionId
      expect(await on('c-1')).toBe('v-enrich-2')
      expect(await on('c-2')).toBe('v-enrich-1')
      expect(
        (await h.adapter.getConnectionDeployedWith('c-1', 'org-acme', 'wf-enrich'))?.deployedName,
      ).toBe('Lead enrichment')
    })

    it('without an account, answers the one its newest successful deploy went out on', async () => {
      await h.adapter.createConnection(write())
      await addToProjects(h)
      await h.adapter.createConnection(write({ id: 'c-2' }))
      await addToProjects(h, ['p-101'], 'c-2')
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.db.insert(h.schema.deployments).values([
        {
          id: 'd-4',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-1',
          connectionId: 'c-2',
          serviceName: 'svc',
          status: 'success',
          createdAt: '2026-10-23T00:00:00.000Z',
        },
        // A newer failed deploy on c-1 does not make it the live one.
        {
          id: 'd-5',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-2',
          connectionId: 'c-1',
          serviceName: 'svc',
          status: 'failed',
          createdAt: '2026-10-24T00:00:00.000Z',
        },
      ])
      const newest = await h.adapter.getConnectionDeployedWith(null, 'org-acme', 'wf-enrich')
      expect(newest?.id).toBe('c-2')
      expect((await h.adapter.getLiveAccount(null, 'org-acme', 'wf-enrich'))?.id).toBe('c-2')
      expect(newest?.deployedVersionId).toBe('v-enrich-1')
      // Taken down there, the account before it is the live one.
      await h.db
        .update(h.schema.deployments)
        .set({ status: 'taken_down' })
        .where(eq(h.schema.deployments.id, 'd-4'))
      expect((await h.adapter.getConnectionDeployedWith(null, 'org-acme', 'wf-enrich'))?.id).toBe(
        'c-1',
      )
      expect((await h.adapter.getLiveAccount(null, 'org-acme', 'wf-enrich'))?.id).toBe('c-1')
      expect(await h.adapter.getLiveAccount(null, 'org-globex', 'wf-enrich')).toBeNull()
      expect(await h.adapter.getLiveAccount(null, 'org-acme', 'wf-draft')).toBeNull()
      // Another organization, or a workflow never deployed: nothing.
      expect(await h.adapter.getConnectionDeployedWith(null, 'org-globex', 'wf-enrich')).toBeNull()
      expect(await h.adapter.getConnectionDeployedWith(null, 'org-acme', 'wf-draft')).toBeNull()
    })

    it('names a run’s workflow as the run was started, else as its version’s deploy named it, its own account’s first', async () => {
      await h.adapter.createConnection(write())
      await h.adapter.createConnection(write({ id: 'c-2', name: 'Acme staging' }))
      const d = h.schema.deployments
      await h.db.delete(d).where(eq(d.workflowId, 'wf-enrich'))
      const dep = (id: string, over: Partial<typeof d.$inferInsert>) => ({
        id,
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2' as string | null,
        versionNumber: 2,
        serviceName: 'awaitstep-wf-enrich',
        status: 'success',
        createdAt: '2026-10-22T00:00:00.000Z',
        updatedAt: '2026-10-22T00:00:00.000Z',
        ...over,
      })
      await h.adapter.createRun({
        id: 'run-n',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: 'c-1',
        instanceId: 'i-n',
        status: 'running',
      })
      const named = async () =>
        (await h.adapter.getRunControl('run-n', 'wf-enrich', 'org-acme'))?.deployedName
      // Never deployed, or only a deploy that failed: none, so the workflow's own name stands in.
      expect(await named()).toBeNull()
      await h.db.insert(d).values(dep('d-failed', { connectionId: 'c-1', deployedName: 'failed', status: 'failed' })) // prettier-ignore
      expect(await named()).toBeNull()
      // The same version on two accounts, the other's deploy newer: the run's own account wins.
      await h.db.insert(d).values([
        dep('d-own', { connectionId: 'c-1', deployedName: 'own' }),
        dep('d-other', { connectionId: 'c-2', deployedName: 'other', createdAt: '2026-10-23T00:00:00.000Z' }), // prettier-ignore
      ])
      expect(await named()).toBe('own')
      // Taken down there: the row stays, and still says what the run ran under.
      await h.db.update(d).set({ status: 'taken_down' }).where(eq(d.id, 'd-own'))
      expect(await named()).toBe('own')
      // Nothing left on its own account: another account's deploy of the version.
      await h.db.delete(d).where(eq(d.id, 'd-own'))
      expect(await named()).toBe('other')
      // The run's version deleted: both rows lost the id and kept the number.
      await h.db.insert(d).values([
        dep('d-v3', { versionId: null, versionNumber: 3, connectionId: 'c-1', deployedName: 'v3' }),
        dep('d-v4', { versionId: null, versionNumber: 4, connectionId: 'c-1', deployedName: 'v4', createdAt: '2026-10-24T00:00:00.000Z' }), // prettier-ignore
      ])
      const r = h.schema.workflowRuns
      await h.db.update(r).set({ versionId: null, versionNumber: 3 }).where(eq(r.id, 'run-n'))
      expect(await named()).toBe('v3')
      // The name the run itself was started under comes before any deploy's.
      await h.db.update(r).set({ deployedName: 'Started under' }).where(eq(r.id, 'run-n'))
      expect(await named()).toBe('Started under')
    })

    it('reads what run control needs in one go, the account only when it is the organization’s', async () => {
      await h.adapter.createConnection(write())
      await addToProjects(h)
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1', deployedName: 'From the deploy' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.adapter.createRun({
        id: 'run-c',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: 'c-1',
        instanceId: 'i-c',
        status: 'running',
      })
      const target = await h.adapter.getRunControl('run-c', 'wf-enrich', 'org-acme')
      expect(target).toMatchObject({
        runId: 'run-c',
        status: 'running',
        instanceId: 'i-c',
        connectionId: 'c-1',
        deployedName: 'From the deploy',
      })
      expect(target?.connection?.credentials).toBe(CREDS)
      // Another organization's caller gets the run but never its account.
      expect(
        (await h.adapter.getRunControl('run-c', 'wf-enrich', 'org-globex'))?.connection,
      ).toBeNull()
      // Another workflow's address finds nothing.
      expect(await h.adapter.getRunControl('run-c', 'wf-sync', 'org-acme')).toBeNull()
    })

    it('reads, with a run’s control, what a call to its tracker is signed for, only through the organization’s account', async () => {
      await h.adapter.createConnection(write())
      await h.db
        .update(h.schema.deployments)
        .set({
          connectionId: 'c-1',
          status: 'success',
          serviceUrl: 'https://orders.example.workers.dev',
          configSnapshot: '{"runTracker":true}',
        })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.adapter.createRun({
        id: 'run-t',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: 'c-1',
        instanceId: 'i-t',
        status: 'running',
      })
      // Nothing deployed with a key yet: a deploy from before runs reported themselves.
      expect(await h.adapter.getRunControl('run-t', 'wf-enrich', 'org-acme')).toMatchObject({
        reportKey: null,
        live: { serviceUrl: 'https://orders.example.workers.dev', settings: '{"runTracker":true}' },
      })
      await h.db.insert(h.schema.runReportKeys).values({ workflowId: 'wf-enrich', connectionId: 'c-1', key: 'key-1', createdAt: T0 }) // prettier-ignore
      const target = await h.adapter.getRunControl('run-t', 'wf-enrich', 'org-acme')
      expect(target?.reportKey).toBe('key-1')
      expect(typeof target?.live?.versionNumber).toBe('number')
      // Another organization's caller is given neither the key nor where the workflow answers.
      expect(await h.adapter.getRunControl('run-t', 'wf-enrich', 'org-globex')).toMatchObject({
        connection: null,
        live: { versionId: null, versionNumber: null, serviceUrl: null, settings: null },
        reportKey: null,
      })
    })

    it('reads, with a run’s tracker, what a call to it is signed for and where, without the account’s credentials', async () => {
      await h.adapter.createConnection(write())
      await h.db
        .update(h.schema.deployments)
        .set({
          connectionId: 'c-1',
          status: 'success',
          serviceUrl: 'https://orders.example.workers.dev',
          configSnapshot: '{"runTracker":true}',
        }) // prettier-ignore
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.adapter.createRun({ id: 'run-k', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: 'c-1', instanceId: 'i-k', status: 'running' }) // prettier-ignore
      await h.db.insert(h.schema.runReportKeys).values({ workflowId: 'wf-enrich', connectionId: 'c-1', key: 'key-1', createdAt: T0 }) // prettier-ignore
      const tracker = await h.adapter.getRunTracker('run-k', 'wf-enrich', 'org-acme')
      expect(tracker).toMatchObject({
        status: 'running',
        instanceId: 'i-k',
        connectionId: 'c-1',
        provider: expect.any(String),
        reportKey: 'key-1',
        live: { serviceUrl: 'https://orders.example.workers.dev', settings: '{"runTracker":true}' },
      })
      const control = await h.adapter.getRunControl('run-k', 'wf-enrich', 'org-acme')
      expect(tracker?.live).toEqual(control?.live)
      expect(tracker?.reportKey).toBe(control?.reportKey)
      expect(tracker).not.toHaveProperty('connection')
      expect(JSON.stringify(tracker)).not.toContain(CREDS)
      // Another organization's caller is given neither the key nor where the workflow answers.
      expect(await h.adapter.getRunTracker('run-k', 'wf-enrich', 'org-globex')).toMatchObject({
        provider: null,
        reportKey: null,
        live: { versionId: null, versionNumber: null, serviceUrl: null, settings: null },
      })
      // Another workflow's address finds nothing.
      expect(await h.adapter.getRunTracker('run-k', 'wf-sync', 'org-acme')).toBeNull()
    })

    it('reads how a run came out with no account beside it, only for its workflow and organization', async () => {
      await h.adapter.createConnection(write())
      await h.adapter.createRun({
        id: 'run-s',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: 'c-1',
        instanceId: 'i-s',
        status: 'running',
      })
      await h.adapter.createRun({
        id: 'run-t',
        workflowId: 'wf-sync',
        versionId: 'v-sync-1',
        versionNumber: 1,
        connectionId: null,
        instanceId: 'i-t',
        status: 'errored',
        error: '{"name":"E","message":"m"}',
      })
      const ours = { runId: 'run-s', workflowId: 'wf-enrich', organizationId: 'org-acme' }
      // Several at once, in one statement, each answered at its own place in the list.
      // The D1 harness does not count statements.
      const before = h.statements?.n
      const [found, theirs, wrongWorkflow, other, again, missing] = await h.adapter.getRunOutcomes([
        ours,
        { ...ours, organizationId: 'org-globex' },
        { ...ours, workflowId: 'wf-sync' },
        { runId: 'run-t', workflowId: 'wf-sync', organizationId: 'org-acme' },
        ours,
        { ...ours, runId: 'run-none' },
      ])
      if (before !== undefined) expect(h.statements!.n - before).toBe(1)
      // What the workflow is comes with it: a function's runs are calls.
      expect(found).toMatchObject({ status: 'running', error: null, workflowKind: 'workflow', workflowName: 'Lead enrichment' }) // prettier-ignore
      expect(found?.place.organizationId).toBe('org-acme')
      expect(found).not.toHaveProperty('position')
      // Telling of a failure needs no account: nothing of one is read.
      expect(JSON.stringify(found)).not.toContain(CREDS)
      expect(found).not.toHaveProperty('connection')
      // Another organization's ref, another workflow's, a run that is not there: null in their places.
      expect([theirs, wrongWorkflow, missing]).toEqual([null, null, null])
      expect(other).toMatchObject({ status: 'errored', error: '{"name":"E","message":"m"}' })
      expect(again).toEqual(found)
      expect(await h.adapter.getRunOutcomes([])).toEqual([])
    })

    it('reads several workflows’ names and places for failure notices in one statement', async () => {
      // The D1 harness does not count statements.
      const before = h.statements?.n
      const places = await h.adapter.getWorkflowFailurePlaces([
        { workflowId: 'wf-sync', organizationId: 'org-acme' },
        { workflowId: 'wf-enrich', organizationId: 'org-globex' },
        { workflowId: 'wf-none', organizationId: 'org-acme' },
        { workflowId: 'wf-enrich', organizationId: 'org-acme' },
      ])
      if (before !== undefined) expect(h.statements!.n - before).toBe(1)
      expect(places.map((found) => found?.workflowName ?? null)).toEqual([
        (await h.adapter.getWorkflowFailurePlace('wf-sync', 'org-acme'))!.workflowName,
        null,
        null,
        'Lead enrichment',
      ])
      // Each is what the single read answers.
      expect(places[3]).toEqual(await h.adapter.getWorkflowFailurePlace('wf-enrich', 'org-acme'))
    })

    it('reads a run’s page in its own columns, only for its workflow', async () => {
      await h.adapter.createConnection(write())
      await h.adapter.createRun({
        id: 'run-d',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: 'c-1',
        instanceId: 'i-d',
        deployedName: 'Internal',
        status: 'queued',
      })
      const detail = await h.adapter.getRunDetail('run-d', 'wf-enrich')
      expect(Object.keys(detail ?? {}).sort()).toEqual(
        [
          'connectionId',
          'createdAt',
          'durationMs',
          'error',
          'hasParams',
          'id',
          'instanceId',
          'output',
          'responseStatus',
          'status',
          'trigger',
          'updatedAt',
          'versionId',
          'versionNumber',
          'workflowId',
        ].sort(),
      )
      expect(await h.adapter.getRunDetail('run-d', 'wf-sync')).toBeNull()
    })

    it('reads the run its page opens on with its account, in one statement', async () => {
      await h.adapter.createConnection(write())
      await addToProjects(h, ['p-101'])
      await h.adapter.createRun({
        id: 'run-p',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: 'c-1',
        instanceId: 'i-p',
        deployedName: 'Internal',
        status: 'running',
        params: '{"a":1}',
      })
      const page = await h.adapter.getRunPage('run-p', 'wf-enrich', 'org-acme', 'p-101')
      expect(page).toEqual({
        id: 'run-p',
        versionNumber: 2,
        connectionId: 'c-1',
        instanceId: 'i-p',
        status: 'running',
        output: null,
        error: null,
        trigger: null,
        hasParams: true,
        httpOff: false,
        noUrl: false,
        responseStatus: null,
        durationMs: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        account: { name: 'Acme production', accountSuffix: 'aaaa' },
      })
      expect(await h.adapter.getRunPage('run-p', 'wf-sync', 'org-acme', 'p-101')).toBeNull()
      // A project that never added it is not told of it; another organization does not have it at all.
      expect(
        (await h.adapter.getRunPage('run-p', 'wf-enrich', 'org-acme', 'p-202'))?.account,
      ).toBeNull()
      // Still live on it: named, its account id left out.
      await h.adapter.createDeployment({
        id: 'dep-run-page',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: 'c-1',
        serviceName: 'svc',
        status: 'success',
      })
      expect(
        (await h.adapter.getRunPage('run-p', 'wf-enrich', 'org-acme', 'p-202'))?.account,
      ).toEqual({ name: 'Acme production', accountSuffix: null })
      expect(
        (await h.adapter.getRunPage('run-p', 'wf-enrich', 'org-globex', 'p-101'))?.account,
      ).toBeNull()
      // What that account runs now has HTTP off on its Trigger node: nothing answers a call there.
      const again = () =>
        h.adapter.getRunPage('run-p', 'wf-enrich', 'org-acme', 'p-101', { httpOff: true })
      const live = (trigger: unknown) =>
        h.db
          .update(h.schema.workflowVersions)
          .set({ ir: JSON.stringify({ trigger }) })
          .where(eq(h.schema.workflowVersions.id, 'v-enrich-2'))
      await live({ inputs: [], http: { method: 'GET' } })
      expect((await again())?.httpOff).toBe(false)
      await live({ inputs: [], schedules: [{ cron: '0 9 * * *' }] })
      expect((await again())?.httpOff).toBe(true)
      // Read only where it is asked for.
      expect((await h.adapter.getRunPage('run-p', 'wf-enrich', 'org-acme', 'p-101'))?.httpOff).toBe(
        false,
      )
      // A trigger of an older shape is no Trigger node: that version is still called.
      await live({ type: 'http' })
      expect((await again())?.httpOff).toBe(false)
      // What that account runs has no URL (no workers.dev address, no route): nothing to call again.
      expect((await again())?.noUrl).toBe(true)
      await h.db
        .update(h.schema.deployments)
        .set({ serviceUrl: 'https://w.acme.workers.dev' })
        .where(eq(h.schema.deployments.id, 'dep-run-page'))
      expect((await again())?.noUrl).toBe(false)
    })

    it('reads what moves with its steps in one statement, each sent once and in order', async () => {
      await h.adapter.createRun({
        id: 'run-m',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: null,
        instanceId: 'i-m',
        status: 'running',
      })
      expect(await h.adapter.getRunStateWithSteps('run-m', 'wf-enrich')).toMatchObject({
        record: { status: 'running', output: null, error: null },
        steps: [],
      })
      const at = '2026-12-01T00:00:00.000Z'
      const row = { runId: 'run-m', kind: 'do', stepIndex: 1, status: 'complete', attemptCount: 2, createdAt: at, updatedAt: at } // prettier-ignore
      await h.db.insert(h.schema.workflowRunSteps).values([
        { ...row, id: 's-2', stepName: 'Second', startedAt: '2026-12-01T00:00:02.000Z' },
        {
          ...row,
          id: 's-1',
          nodeId: 'n1',
          stepName: 'First',
          startedAt: '2026-12-01T00:00:01.000Z',
          endedAt: '2026-12-01T00:00:01.500Z',
          error: '{"message":"once"}',
          output: '{"never":"listed"}',
        },
      ])
      const found = await h.adapter.getRunStateWithSteps('run-m', 'wf-enrich')
      expect(found?.steps).toEqual([
        {
          id: 's-1',
          nodeId: 'n1',
          stepName: 'First',
          kind: 'do',
          stepIndex: 1,
          status: 'complete',
          attemptCount: 2,
          error: '{"message":"once"}',
          startedAt: '2026-12-01T00:00:01.000Z',
          endedAt: '2026-12-01T00:00:01.500Z',
        },
        expect.objectContaining({ id: 's-2', nodeId: null, endedAt: null }),
      ])
      // The same steps as the list read by itself.
      const listed = await h.adapter.listRunSteps('run-m', 'wf-enrich')
      expect(found?.steps?.map((s) => s.id)).toEqual(listed.map((s) => s.id))
      expect(await h.adapter.getRunStateWithSteps('run-m', 'wf-sync')).toBeNull()
    })

    it('sends a run’s steps only when its tracker has delivered since the last read', async () => {
      await h.adapter.createRun({ id: 'run-h', workflowId: 'wf-enrich', versionId: 'v-enrich-2', versionNumber: 2, connectionId: null, instanceId: 'i-h', status: 'running' }) // prettier-ignore
      const delivered = (generation: number, stepsRev: number) =>
        h.db
          .update(h.schema.workflowRuns)
          .set({ generation, stepsRev })
          .where(eq(h.schema.workflowRuns.id, 'run-h'))
      const at = '2026-12-01T00:00:00.000Z'
      await h.db.insert(h.schema.workflowRunSteps).values({ id: 's-h', runId: 'run-h', stepName: 'Only', kind: 'do', stepIndex: 1, status: 'complete', createdAt: at, updatedAt: at }) // prettier-ignore
      const read = (seen?: { generation: number; rev: number }) =>
        h.adapter.getRunStateWithSteps('run-h', 'wf-enrich', seen)
      // No tracker has delivered: asked with nothing the steps come, asked with that state they do not.
      const none = { generation: 0, rev: 0 }
      expect(await read()).toMatchObject({ stepsAt: none, steps: [{ id: 's-h' }] })
      expect(await read(none)).toMatchObject({ stepsAt: none, steps: null, record: { status: 'running' } }) // prettier-ignore
      await delivered(7, 3)
      expect(await read(none)).toMatchObject({ stepsAt: { generation: 7, rev: 3 }, steps: [{ id: 's-h' }] }) // prettier-ignore
      expect(await read({ generation: 7, rev: 3 })).toMatchObject({ steps: null, record: { status: 'running' } }) // prettier-ignore
      await delivered(7, 4)
      expect(await read({ generation: 7, rev: 3 })).toMatchObject({ stepsAt: { generation: 7, rev: 4 }, steps: [{ id: 's-h' }] }) // prettier-ignore
      // Another tracker at the same revision is another state.
      await delivered(8, 4)
      expect(await read({ generation: 7, rev: 4 })).toMatchObject({ steps: [{ id: 's-h' }] })
      expect(await h.adapter.getRunStateWithSteps('run-h', 'wf-sync', none)).toBeNull()
    })

    it('answers where it is live on an account: provider and newest URL, and null elsewhere', async () => {
      await h.adapter.createConnection(write())
      await addToProjects(h)
      await h.adapter.createConnection(write({ id: 'c-2' }))
      await addToProjects(h, ['p-101'], 'c-2')
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1', serviceUrl: 'https://old.acme.workers.dev' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.db.insert(h.schema.deployments).values([
        {
          id: 'd-new',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-2',
          versionNumber: 2,
          connectionId: 'c-1',
          serviceName: 'svc',
          serviceUrl: 'https://fn.acme.workers.dev',
          configSnapshot: '{"workersDev":true}',
          status: 'success',
          createdAt: '2026-10-30T00:00:00.000Z',
        },
        {
          id: 'd-failed',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-2',
          connectionId: 'c-2',
          serviceName: 'svc',
          serviceUrl: 'https://never.acme.workers.dev',
          status: 'failed',
          createdAt: '2026-10-31T00:00:00.000Z',
        },
      ])
      expect(await h.adapter.getLiveService('c-1', 'org-acme', 'wf-enrich')).toEqual({
        connectionId: 'c-1',
        provider: 'cloudflare',
        serviceUrl: 'https://fn.acme.workers.dev',
        // The settings that deploy went out with: its URL is judged against them.
        deploySettings: '{"workersDev":true}',
        // The newest deploy's version, so a call records what answered it.
        versionId: 'v-enrich-2',
        versionNumber: 2,
        // That version has no Trigger node.
        liveTrigger: null,
      })
      // Only a failed deploy there; another organization; another workflow.
      expect(await h.adapter.getLiveService('c-2', 'org-acme', 'wf-enrich')).toBeNull()
      expect(await h.adapter.getLiveService('c-1', 'org-globex', 'wf-enrich')).toBeNull()
      expect(await h.adapter.getLiveService('c-1', 'org-acme', 'wf-draft')).toBeNull()
      // No account named: the newest successful deploy's (the failed one on c-2 is not live).
      expect(await h.adapter.getLiveService(null, 'org-acme', 'wf-enrich')).toMatchObject({
        connectionId: 'c-1',
        serviceUrl: 'https://fn.acme.workers.dev',
      })
      expect(await h.adapter.getLiveService(null, 'org-globex', 'wf-enrich')).toBeNull()
      expect(await h.adapter.getLiveService(null, 'org-acme', 'wf-draft')).toBeNull()
    })
  })

  describe('the list', () => {
    it('names who added it, its projects and its successful deployments', async () => {
      await h.adapter.createConnection(
        write({ allProjects: false, projectIds: ['p-101', 'p-202'] }),
      )
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1' })
        .where(eq(h.schema.deployments.id, 'd-3'))

      const { data } = await h.adapter.listConnections('org-acme', { visibleTo: 'all' })
      expect(data).toHaveLength(1)
      expect(data[0]).toMatchObject({
        id: 'c-1',
        createdByName: 'Ben Okoro',
        allProjects: false,
        projects: [
          { id: 'p-101', name: 'Project 101', slug: 'project-101' },
          { id: 'p-202', name: 'Project 202', slug: 'project-202' },
        ],
        hiddenProjects: 0,
        // d-3 failed: only d-1 and d-2 count.
        deployments: { count: 2, lastAt: '2026-10-22T00:00:00.000Z' },
        ...LISTED,
      })
    })

    it('names only the projects the reader can see and counts the rest', async () => {
      await h.adapter.createConnection(
        write({ allProjects: false, projectIds: ['p-101', 'p-202'] }),
      )
      const as = async (
        visibleTo: { userId: string } | { projectId: string } | { projectIds: string[] },
      ) => (await h.adapter.listConnections('org-acme', { visibleTo })).data[0]!
      expect(await as({ userId: 'u-ama' })).toMatchObject({
        projects: [{ id: 'p-101' }, { id: 'p-202' }],
        hiddenProjects: 0,
      })
      expect(await as({ userId: 'u-dan' })).toMatchObject({
        projects: [{ id: 'p-101' }],
        hiddenProjects: 1,
      })
      expect(await as({ userId: 'u-fay' })).toMatchObject({ projects: [], hiddenProjects: 2 })
      expect(await as({ projectId: 'p-202' })).toMatchObject({
        projects: [{ id: 'p-202' }],
        hiddenProjects: 1,
      })
      // A scoped key sees only the projects in its set — never widened beyond it.
      expect(await as({ projectIds: ['p-202'] })).toMatchObject({
        projects: [{ id: 'p-202' }],
        hiddenProjects: 1,
      })
      expect(await as({ projectIds: ['p-101', 'p-202'] })).toMatchObject({
        projects: [{ id: 'p-101' }, { id: 'p-202' }],
        hiddenProjects: 0,
      })
      expect(await as({ projectIds: [] })).toMatchObject({ projects: [], hiddenProjects: 2 })
    })

    it('lists no deployments and no projects for a fresh all-projects connection', async () => {
      await h.adapter.createConnection(write())
      const [row] = (await h.adapter.listConnections('org-acme')).data
      expect(row).toMatchObject({
        allProjects: true,
        projects: [],
        hiddenProjects: 0,
        deployments: { count: 0, lastAt: null },
      })
    })

    it('keeps to the connections serving a project when asked', async () => {
      await h.adapter.createConnection(write({ id: 'c-all' }))
      await h.adapter.createConnection(
        write({ id: 'c-101', allProjects: false, projectIds: ['p-101'] }),
      )
      await h.adapter.createConnection(
        write({ id: 'c-202', allProjects: false, projectIds: ['p-202'] }),
      )
      const ids = async (projectId: string) =>
        (await h.adapter.listConnections('org-acme', { project: { id: projectId } })).data
          .map((c) => c.id)
          .sort()
      expect(await ids('p-101')).toEqual(['c-101', 'c-all'])
      expect(await ids('p-202')).toEqual(['c-202', 'c-all'])
      const bySlug = async (slug: string) =>
        (await h.adapter.listConnections('org-acme', { project: { slug } })).data
          .map((c) => c.id)
          .sort()
      expect(await bySlug('project-202')).toEqual(['c-202', 'c-all'])
      // Globex's project, and a slug nobody uses: nothing, not the all-projects ones.
      expect(await bySlug('app')).toEqual([])
      expect(await ids('p-g')).toEqual([])
      // A project the reader can't see matches nothing either: the filter never tells it exists.
      const asFay = async (project: { slug: string } | { id: string }) =>
        (await h.adapter.listConnections('org-acme', { project, visibleTo: { userId: 'u-fay' } }))
          .data
      expect(await asFay({ slug: 'project-202' })).toEqual([])
      expect(await asFay({ id: 'p-202' })).toEqual([])
      expect(
        (
          await h.adapter.listConnections('org-acme', {
            project: { id: 'p-101' },
            visibleTo: { userId: 'u-dan' },
          })
        ).data
          .map((c) => c.id)
          .sort(),
      ).toEqual(['c-101', 'c-all'])
    })

    it('lists only the organization’s connections', async () => {
      await h.adapter.createConnection(write())
      await h.adapter.createConnection(
        write({ id: 'c-g', organizationId: 'org-globex', createdBy: 'u-cleo' }),
      )
      expect((await h.adapter.listConnections('org-globex')).data.map((c) => c.id)).toEqual(['c-g'])
    })
  })

  describe('the organization’s accounts', () => {
    it('lists only the organization’s own accounts with what the page shows, never their credentials', async () => {
      await h.adapter.createConnection(write({ id: 'c-1', name: 'Acme production' }))
      await h.adapter.createConnection(
        write({ id: 'c-g', organizationId: 'org-globex', createdBy: 'u-cleo' }),
      )
      await h.adapter.createProjectConnection({
        id: 'c-own',
        projectId: 'p-101',
        organizationId: 'org-acme',
        createdBy: 'u-ben',
        provider: 'cloudflare',
        name: 'Checkout staging',
        credentials: CREDS,
        token: { status: 'active', expiresAt: null, checkedAt: NOW },
        makeDefault: true,
      })
      const { data, nextCursor } = await h.adapter.listConnectionAccounts('org-acme')
      expect(nextCursor).toBeNull()
      expect(data).toHaveLength(1)
      expect(Object.keys(data[0]!).sort()).toEqual([
        'accountSuffix',
        'authKind',
        'canDeploy',
        'createdAt',
        'id',
        'name',
        'provider',
        'tokenStatus',
      ])
      expect(data[0]).toMatchObject({
        id: 'c-1',
        name: 'Acme production',
        ...LISTED,
        tokenStatus: 'unchecked',
      })
      expect((await h.adapter.listConnectionAccounts('org-globex')).data.map((r) => r.id)).toEqual([
        'c-g',
      ])
    })

    it('leaves out the providers it is told to', async () => {
      await h.adapter.createConnection(write({ id: 'c-mine' }))
      await h.adapter.createConnection(write({ id: 'c-run', provider: 'instance-run' }))
      const ids = async (excludeProviders: string[]) =>
        (await h.adapter.listConnectionAccounts('org-acme', {}, { excludeProviders })).data.map(
          (r) => r.id,
        )
      expect((await ids([])).sort()).toEqual(['c-mine', 'c-run'])
      expect(await ids(['instance-run'])).toEqual(['c-mine'])
    })

    it('pages newest first, as the list orders them', async () => {
      for (const [id, at] of [
        ['c-a', '2026-10-01T00:00:00.000Z'],
        ['c-b', '2026-10-02T00:00:00.000Z'],
        ['c-c', '2026-10-02T00:00:00.000Z'],
      ] as const) {
        await h.adapter.createConnection(write({ id }))
        await h.db
          .update(h.schema.connections)
          .set({ createdAt: at })
          .where(eq(h.schema.connections.id, id))
      }
      const first = await h.adapter.listConnectionAccounts('org-acme', { limit: 2 })
      expect(first.data.map((r) => r.id)).toEqual(['c-c', 'c-b'])
      expect(first.nextCursor).not.toBeNull()
      const second = await h.adapter.listConnectionAccounts('org-acme', {
        limit: 2,
        cursor: first.nextCursor,
      })
      expect(second.data.map((r) => r.id)).toEqual(['c-a'])
      expect(second.nextCursor).toBeNull()
      const listed = (await h.adapter.listConnections('org-acme', { visibleTo: 'all' })).data
      expect(listed.map((r) => r.id)).toEqual(['c-c', 'c-b', 'c-a'])
    })
  })

  describe('what is not secret about the credentials', () => {
    const listed = async () => (await h.adapter.listConnections('org-acme')).data[0]

    it('is written with every write of them, and stays when something else changes', async () => {
      await h.adapter.createConnection(write())
      expect(await listed()).toMatchObject(LISTED)
      await h.adapter.updateConnection('c-1', { organizationId: 'org-acme', name: 'Renamed' })
      expect(await listed()).toMatchObject({ name: 'Renamed', ...LISTED })
      const granted = { accountSuffix: 'bbbb', authKind: 'oauth', canDeploy: false } as const
      const updated = await h.adapter.updateConnection('c-1', {
        organizationId: 'org-acme',
        credentials: JSON.stringify({ accountId: 'b'.repeat(32), authKind: 'oauth' }),
        facts: granted,
      })
      expect(updated).toMatchObject(granted)
      expect(await listed()).toMatchObject(granted)
      expect((await h.adapter.listConnectionAccounts('org-acme')).data[0]).toMatchObject(granted)
    })

    it('is derived once for rows stored before it was kept, and never over a newer write', async () => {
      const at = { createdAt: NOW, updatedAt: NOW }
      const old = (id: string) => ({
        id,
        organizationId: 'org-acme',
        createdBy: 'u-ben',
        provider: 'cloudflare',
        name: id,
        credentials: CREDS,
        ...at,
      })
      await h.db.insert(h.schema.connections).values([old('c-a'), old('c-b'), old('c-c')])
      await h.adapter.createConnection(write({ id: 'c-new' }))
      // Listed as a pasted token with no account named until derived, as a row that can't be read is.
      expect(
        (await h.adapter.listConnections('org-acme')).data.find((row) => row.id === 'c-a'),
      ).toMatchObject({ accountSuffix: null, authKind: 'api-token', canDeploy: true })

      const first = await h.adapter.connectionsMissingFacts(2)
      expect(first).toEqual([
        { id: 'c-a', provider: 'cloudflare', credentials: CREDS },
        { id: 'c-b', provider: 'cloudflare', credentials: CREDS },
      ])
      expect((await h.adapter.connectionsMissingFacts(2, 'c-b')).map((row) => row.id)).toEqual([
        'c-c',
      ])
      // A token replaced after the pass read the row carries its own facts: they win.
      const replaced = {
        accountSuffix: 'cccc',
        accountId: 'acct-cccc',
        authKind: 'oauth',
        canDeploy: false,
      } as const
      await h.adapter.updateConnection('c-b', {
        organizationId: 'org-acme',
        credentials: CREDS,
        facts: replaced,
      })
      expect(
        await h.adapter.storeConnectionFacts([
          { id: 'c-a', facts: FACTS },
          { id: 'c-b', facts: FACTS },
        ]),
      ).toBe(1)
      const rows = (await h.adapter.listConnections('org-acme')).data
      expect(rows.find((row) => row.id === 'c-a')).toMatchObject(LISTED)
      const { accountId: _replacedId, ...replacedListed } = replaced
      expect(rows.find((row) => row.id === 'c-b')).toMatchObject(replacedListed)
      expect((await h.adapter.connectionsMissingFacts(10)).map((row) => row.id)).toEqual(['c-c'])
      expect(await h.adapter.storeConnectionFacts([])).toBe(0)
      // A new account whose write gave no facts waits to be derived too, and lists the same way.
      await h.adapter.createConnection({ ...write({ id: 'c-d' }), facts: undefined })
      expect((await h.adapter.connectionsMissingFacts(10)).map((row) => row.id)).toEqual([
        'c-c',
        'c-d',
      ])
      expect(
        (await h.adapter.listConnections('org-acme')).data.find((row) => row.id === 'c-d'),
      ).toMatchObject({ accountSuffix: null, authKind: 'api-token', canDeploy: true })
    })
  })

  describe('token checks', () => {
    it('hands out never-checked rows first, then the oldest checks, up to the limit', async () => {
      const at = (checkedAt: string | null) => ({
        token: { status: 'active' as const, expiresAt: null, checkedAt },
      })
      await h.adapter.createConnection(write({ id: 'c-old', ...at('2026-10-28T00:00:00.000Z') }))
      await h.adapter.createConnection(write({ id: 'c-new', ...at('2026-10-30T11:00:00.000Z') }))
      await h.adapter.createConnection(write({ id: 'c-never' }))
      await h.adapter.createConnection(write({ id: 'c-older', ...at('2026-10-27T00:00:00.000Z') }))
      const due = await h.adapter.connectionsDueForTokenCheck(
        'cloudflare',
        '2026-10-29T12:00:00.000Z',
        2,
      )
      expect(due.map((c) => c.id)).toEqual(['c-never', 'c-older'])
      expect(due[0]!.credentials).toBe(CREDS)
    })

    it('records a check on a row whose check time has finer precision than it reads back', async () => {
      await h.adapter.createConnection(write())
      // pg keeps microseconds when something other than the app writes the time.
      await h.db
        .update(h.schema.connections)
        .set({ tokenCheckedAt: '2026-10-28T00:00:00.123456' })
        .where(eq(h.schema.connections.id, 'c-1'))
      const [due] = await h.adapter.connectionsDueForTokenCheck('cloudflare', NOW, 1)
      expect(
        await h.adapter.recordConnectionTokenCheck('c-1', due!.tokenCheckedAt, {
          status: 'active',
          expiresAt: null,
          checkedAt: NOW,
        }),
      ).not.toBeNull()
    })

    it('takes turns across organizations, so one with many can’t hold back the rest', async () => {
      for (let i = 0; i < 4; i++) await h.adapter.createConnection(write({ id: `c-acme-${i}` }))
      await h.adapter.createConnection(
        write({ id: 'c-globex', organizationId: 'org-globex', createdBy: 'u-cleo' }),
      )
      const due = await h.adapter.connectionsDueForTokenCheck('cloudflare', NOW, 2)
      expect(due.map((c) => c.organizationId).sort()).toEqual(['org-acme', 'org-globex'])
    })

    it('records a check unless the token was checked again since it was read', async () => {
      await h.adapter.createConnection(write())
      const check = { status: 'invalid' as const, expiresAt: null, checkedAt: NOW }
      expect(await h.adapter.recordConnectionTokenCheck('c-1', null, check)).toEqual({
        organizationId: 'org-acme',
        organizationSlug: 'acme',
        projectSlug: null,
        projectName: null,
      })
      // Read before that write: stale, so it is skipped.
      expect(
        await h.adapter.recordConnectionTokenCheck('c-1', null, {
          status: 'active',
          expiresAt: null,
          checkedAt: '2026-10-30T12:05:00.000Z',
        }),
      ).toBeNull()
      expect((await h.adapter.getProviderConnectionById('c-1'))?.tokenStatus).toBe('invalid')
      // Read after it: written.
      expect(
        await h.adapter.recordConnectionTokenCheck('c-1', NOW, {
          status: 'active',
          expiresAt: null,
          checkedAt: '2026-10-31T12:00:00.000Z',
        }),
      ).not.toBeNull()
    })
  })

  describe('expiry warnings', () => {
    async function inbox(userId: string) {
      const rows = await h.db
        .select()
        .from(h.schema.notifications)
        .where(eq(h.schema.notifications.userId, userId))
      return rows.map((r: { groupKey: string; meta: string }) => ({
        groupKey: r.groupKey,
        meta: JSON.parse(r.meta) as unknown,
      }))
    }

    const token = (expiresAt: string | null, status: 'active' | 'invalid' = 'active') => ({
      token: { status, expiresAt, checkedAt: NOW },
    })

    it('warns the creator and the owners and admins once each, inside the window', async () => {
      // Created by Dan (a member): he, Ama (owner) and Ben (admin) are told; Fay isn't.
      await h.adapter.createConnection(
        write({ createdBy: 'u-dan', ...token('2026-11-05T12:00:00.000Z') }),
      )
      expect(await h.adapter.notifyExpiringConnections(expiring())).toBe(3)
      expect(await h.adapter.notifyExpiringConnections(expiring())).toBe(0)
      expect(await inbox('u-fay')).toEqual([])
      expect(await inbox('u-dan')).toEqual([
        {
          groupKey: 'connection.token_expiring:c-1:2026-11-05T12:00:00.000Z:7d',
          meta: { connection: 'Acme production', expiresAt: '2026-11-05T12:00:00.000Z' },
        },
      ])
    })

    it('warns a second time inside the last day, and afresh for a new expiry', async () => {
      await h.adapter.createConnection(write(token('2026-10-31T06:00:00.000Z')))
      expect(await h.adapter.notifyExpiringConnections(expiring())).toBe(2)
      await h.adapter.updateConnection('c-1', {
        organizationId: 'org-acme',
        ...token('2026-11-04T06:00:00.000Z'),
      })
      expect(await h.adapter.notifyExpiringConnections(expiring())).toBe(2)
      expect((await inbox('u-ben')).map((r) => r.groupKey).sort()).toEqual([
        'connection.token_expiring:c-1:2026-10-31T06:00:00.000Z:1d',
        'connection.token_expiring:c-1:2026-11-04T06:00:00.000Z:7d',
      ])
    })

    it('leaves out tokens without expiry, far off, already expired or dead', async () => {
      await h.adapter.createConnection(write({ id: 'c-none', ...token(null) }))
      await h.adapter.createConnection(write({ id: 'c-far', ...token('2026-12-01T00:00:00.000Z') }))
      await h.adapter.createConnection(
        write({ id: 'c-gone', ...token('2026-10-29T00:00:00.000Z') }),
      )
      await h.adapter.createConnection(
        write({ id: 'c-dead', ...token('2026-11-02T00:00:00.000Z', 'invalid') }),
      )
      expect(await h.adapter.notifyExpiringConnections(expiring())).toBe(0)
    })

    it('takes back one connection’s warnings with the write that makes them stale, and no one else’s', async () => {
      const warnings = (id: string) => [
        `connection.token_expiring:${id}:`,
        `connection.token_invalid:${id}:`,
      ]
      await h.adapter.createConnection(write({ id: 'c_1', ...token('2026-11-05T12:00:00.000Z') }))
      // `_` is a LIKE wildcard: c_1's prefix must not reach c11's rows.
      await h.adapter.createConnection(write({ id: 'c11', ...token('2026-11-05T12:00:00.000Z') }))
      expect(await h.adapter.notifyExpiringConnections(expiring())).toBe(4)

      // A write that does not land takes nothing back: a stale read, another organization.
      expect(
        await h.adapter.updateConnection('c_1', {
          organizationId: 'org-acme',
          credentials: CREDS,
          expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
          clearNotices: warnings('c_1'),
        }),
      ).toBeNull()
      expect(
        await h.adapter.updateConnection('c_1', {
          organizationId: 'org-globex',
          credentials: CREDS,
          clearNotices: warnings('c_1'),
        }),
      ).toBeNull()
      expect(await inbox('u-ben')).toHaveLength(2)

      // The token is replaced: its warnings go in the same unit.
      expect(
        await h.adapter.updateConnection('c_1', {
          organizationId: 'org-acme',
          credentials: CREDS,
          clearNotices: warnings('c_1'),
        }),
      ).not.toBeNull()
      expect((await inbox('u-ben')).map((r) => r.groupKey)).toEqual([
        'connection.token_expiring:c11:2026-11-05T12:00:00.000Z:7d',
      ])

      // A delete that finds no row of this organization takes nothing back.
      expect(
        await h.adapter.deleteConnection('c11', 'org-globex', { clearNotices: warnings('c11') }),
      ).toBe('missing')
      expect(await inbox('u-ben')).toHaveLength(1)
      // A delete takes them with the row, and hands back what the row held.
      expect(
        await h.adapter.deleteConnection('c11', 'org-acme', { clearNotices: warnings('c11') }),
      ).toEqual({
        deleted: { id: 'c11', provider: 'cloudflare', name: 'Acme production', credentials: CREDS },
      })
      expect(await inbox('u-ben')).toEqual([])
      expect(await h.count('connections', "id = 'c11'")).toBe(0)
    })

    it('tells the keepers of a dead token through notify', async () => {
      await h.adapter.createConnection(write({ createdBy: 'u-dan' }))
      const written = await h.adapter.notify({
        idPrefix: 'ntf_inv',
        organizationId: 'org-acme',
        kind: 'expiry',
        event: 'connection.token_invalid',
        needsAction: true,
        groupKey: `connection.token_invalid:c-1:${NOW}`,
        projectId: null,
        workspaceId: null,
        meta: { connection: 'Acme production' },
        recipients: { connectionKeepers: { connectionId: 'c-1' } },
        onRepeat: 'keep',
        now: NOW,
      })
      expect(written.map((r) => r.userId).sort()).toEqual(['u-ama', 'u-ben', 'u-dan'])
    })
  })

  describe('a project’s own account (security review 2026-11-01)', () => {
    // Fay connected it and has since lost the project; Dan is now its project admin.
    async function ownedByP101(expiresAt: string | null) {
      await h.db
        .insert(h.schema.projectMembers)
        .values({ projectId: 'p-101', userId: 'u-dan', role: 'admin', createdAt: T0 })
      await h.adapter.createProjectConnection({
        id: 'c-own',
        projectId: 'p-101',
        organizationId: 'org-acme',
        createdBy: 'u-fay',
        provider: 'cloudflare',
        name: 'Checkout staging',
        credentials: CREDS,
        token: { status: 'active', expiresAt, checkedAt: NOW },
        makeDefault: true,
      })
    }

    it('warns its project admins and the org’s, not a creator who can’t see the project', async () => {
      await ownedByP101('2026-11-05T12:00:00.000Z')
      expect(await h.adapter.notifyExpiringConnections(expiring())).toBe(3)
      expect(await h.count('notifications', "user_id = 'u-fay'")).toBe(0)
      expect(await h.count('notifications', "user_id = 'u-dan'")).toBe(1)
    })

    it('tells the same people of a dead token', async () => {
      await ownedByP101(null)
      const written = await h.adapter.notify({
        idPrefix: 'ntf_inv',
        organizationId: 'org-acme',
        kind: 'expiry',
        event: 'connection.token_invalid',
        needsAction: true,
        groupKey: `connection.token_invalid:c-own:${NOW}`,
        projectId: null,
        workspaceId: null,
        meta: { connection: 'Checkout staging' },
        recipients: { connectionKeepers: { connectionId: 'c-own' } },
        onRepeat: 'keep',
        now: NOW,
      })
      expect(written.map((r) => r.userId).sort()).toEqual(['u-ama', 'u-ben', 'u-dan'])
    })
  })

  describe('project setup', () => {
    async function setup() {
      return h.adapter.getProjectWelcome('p-101', 'u-ama', NOW)
    }

    it('says connected only with a serving account whose token works and hasn’t expired', async () => {
      expect((await setup())?.cloudflareConnected).toBe(false)
      await h.adapter.createConnection(write({ allProjects: false, projectIds: ['p-202'] }))
      await addToProjects(h)
      expect((await setup())?.cloudflareConnected).toBe(false)
      await h.adapter.updateConnection('c-1', {
        organizationId: 'org-acme',
        projectIds: ['p-101'],
        token: { status: 'active', expiresAt: '2026-10-29T00:00:00.000Z', checkedAt: NOW },
      })
      expect((await setup())?.cloudflareConnected).toBe(false)
      await h.adapter.updateConnection('c-1', {
        organizationId: 'org-acme',
        token: { status: 'invalid', expiresAt: null, checkedAt: NOW },
      })
      expect((await setup())?.cloudflareConnected).toBe(false)
      await h.adapter.updateConnection('c-1', {
        organizationId: 'org-acme',
        token: { status: 'active', expiresAt: null, checkedAt: NOW },
      })
      expect((await setup())?.cloudflareConnected).toBe(true)
    })

    it('says connected only once the project has added the account', async () => {
      await h.adapter.createConnection(
        write({ token: { status: 'active', expiresAt: null, checkedAt: NOW } }),
      )
      expect((await setup())?.cloudflareConnected).toBe(false)
      await addToProjects(h, ['p-101'])
      expect((await setup())?.cloudflareConnected).toBe(true)
    })

    it('counts inherited and own variables and live project keys', async () => {
      const v = (
        id: string,
        name: string,
        place: { projectId?: string; workspaceId?: string },
      ) => ({
        id,
        organizationId: 'org-acme',
        projectId: place.projectId ?? null,
        workspaceId: place.workspaceId ?? null,
        createdBy: 'u-ama',
        name,
        value: 'x',
        createdAt: T0,
        updatedAt: T0,
      })
      await h.db
        .insert(h.schema.envVars)
        .values([
          v('v-1', 'REGION', {}),
          v('v-2', 'TOKEN', {}),
          v('v-3', 'TOKEN', { projectId: 'p-101' }),
          v('v-4', 'OWN', { projectId: 'p-101' }),
          v('v-5', 'WS', { projectId: 'p-101', workspaceId: 'ws-sales' }),
        ])
      const key = (id: string, over: Record<string, unknown> = {}) => ({
        id,
        organizationId: 'org-acme',
        level: 'project',
        createdBy: 'u-ama',
        name: id,
        keyHash: `hash-${id}`,
        keyPrefix: 'ask_',
        scopes: '[]',
        createdAt: T0,
        ...over,
      })
      await h.db
        .insert(h.schema.apiKeys)
        .values([
          key('k-live'),
          key('k-revoked', { revokedAt: T0 }),
          key('k-expired', { expiresAt: '2026-10-29T00:00:00.000Z' }),
          key('k-ws', { level: 'workspace' }),
        ])
      await h.db.insert(h.schema.apiKeyProjects).values([
        { keyId: 'k-live', projectId: 'p-101', revokedAt: null },
        { keyId: 'k-revoked', projectId: 'p-101', revokedAt: null },
        { keyId: 'k-expired', projectId: 'p-101', revokedAt: null },
      ])
      await h.db
        .insert(h.schema.apiKeyWorkspaces)
        .values([{ keyId: 'k-ws', workspaceId: 'ws-sales', revokedAt: null }])
      expect(await setup()).toMatchObject({
        cloudflareConnected: false,
        orgVariables: 1,
        projectVariables: 2,
      })
      const inherited = { projectKeys: 1, variables: 3 }
      expect(await h.adapter.getNewWorkspace('p-101', NOW)).toMatchObject(inherited)
      expect(await h.adapter.getWorkspaceWelcome('ws-sales', NOW)).toMatchObject(inherited)
    })
  })

  describe('node usage', () => {
    it('counts workflows using each installed node in their current version only', async () => {
      const ir = (types: string[]) =>
        JSON.stringify({ nodes: types.map((type, i) => ({ id: `n${i}`, type })) })
      await h.db.insert(h.schema.workflowVersions).values([
        {
          id: 'v-enrich-3',
          workflowId: 'wf-enrich',
          version: 3,
          ir: ir(['slack', 'slack']),
          createdAt: T0,
        },
        {
          id: 'v-sync-2',
          workflowId: 'wf-sync',
          version: 2,
          ir: ir(['slack', 'stripe']),
          createdAt: T0,
        },
        { id: 'v-202-1', workflowId: 'wf-202', version: 1, ir: ir(['stripe']), createdAt: T0 },
        { id: 'v-202-2', workflowId: 'wf-202', version: 2, ir: ir(['slack']), createdAt: T0 },
        { id: 'v-g-1', workflowId: 'wf-g', version: 1, ir: ir(['slack']), createdAt: T0 },
      ])
      const current = async (workflowId: string, versionId: string) =>
        h.db
          .update(h.schema.workflows)
          .set({ currentVersionId: versionId })
          .where(eq(h.schema.workflows.id, workflowId))
      await current('wf-enrich', 'v-enrich-3')
      await current('wf-sync', 'v-sync-2')
      // wf-202's draft v2 uses slack; its current v1 doesn't.
      await current('wf-202', 'v-202-1')
      await current('wf-g', 'v-g-1')
      for (const [nodeId, organizationId] of [
        ['slack', 'org-acme'],
        ['stripe', 'org-acme'],
        ['resend', 'org-acme'],
        ['slack', 'org-globex'],
      ] as const) {
        await h.adapter.installNode({
          id: `i-${nodeId}-${organizationId}`,
          organizationId,
          nodeId,
          version: '1.0.0',
          bundle: JSON.stringify({
            definition: { id: nodeId, name: `${nodeId} node`, category: 'Messaging' },
          }),
          installedBy: 'u-ama',
        })
      }
      const usage = await h.adapter.listNodeUsage('org-acme')
      expect(usage.sort((a, b) => a.nodeId.localeCompare(b.nodeId))).toEqual([
        {
          nodeId: 'resend',
          version: '1.0.0',
          name: 'resend node',
          category: 'Messaging',
          description: null,
          usage: 0,
        },
        {
          nodeId: 'slack',
          version: '1.0.0',
          name: 'slack node',
          category: 'Messaging',
          description: null,
          usage: 2,
        },
        {
          nodeId: 'stripe',
          version: '1.0.0',
          name: 'stripe node',
          category: 'Messaging',
          description: null,
          usage: 2,
        },
      ])
      // A reader that shows no usage gets the same installs with none counted.
      const uncounted = await h.adapter.listNodeUsage('org-acme', false)
      expect(uncounted.sort((a, b) => a.nodeId.localeCompare(b.nodeId))).toEqual(
        usage.map((node) => ({ ...node, usage: 0 })),
      )
    })
  })
})

describe('refreshing a connection on read', () => {
  it('renews and persists the credentials through the same read', async () => {
    const h = await sqliteHarness()
    const expiredAt = new Date(Date.now() - 60_000).toISOString()
    const freshAt = new Date(Date.now() + 3_600_000).toISOString()
    const checkedAt = new Date().toISOString()
    await h.adapter.createConnection(
      write({
        id: 'c-refresh',
        credentials: JSON.stringify({
          authKind: 'oauth',
          accountId: 'a'.repeat(32),
          apiToken: 'old-access',
          refreshToken: 'old-refresh',
          expiresAt: expiredAt,
        }),
        token: { status: 'active', expiresAt: expiredAt, checkedAt: NOW },
      }),
    )

    const refresh = vi.fn(async () => ({
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'a'.repeat(32),
        apiToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresAt: freshAt,
      }),
      facts: { accountSuffix: 'aaaa', authKind: 'oauth' as const, canDeploy: false },
      token: { status: 'active' as const, expiresAt: freshAt, checkedAt },
    }))
    const adapter = new DrizzleDatabaseAdapter(h.db, h.schema, {
      dialect: 'sqlite',
      refreshConnection: refresh,
    })

    const read = (await adapter.getConnectionForDeploy(
      'c-refresh',
      'org-acme',
      'p-101',
      'wf-sync',
    ))!.connection
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(JSON.parse(read.credentials)).toMatchObject({
      apiToken: 'new-access',
      refreshToken: 'new-refresh',
    })
    expect(read.tokenExpiresAt).toBe(freshAt)

    // The next read (a plain adapter) sees what the refresh wrote, and the lists its facts.
    expect((await h.adapter.listConnections('org-acme')).data[0]).toMatchObject({
      id: 'c-refresh',
      authKind: 'oauth',
      canDeploy: false,
    })
    const persisted = await h.adapter.getProviderConnectionById('c-refresh')
    // The read hands on the row's new moment: a write "only if unchanged" since it lands.
    expect(read.updatedAt).toBe(persisted!.updatedAt)
    expect(
      await h.adapter.updateConnection('c-refresh', {
        organizationId: 'org-acme',
        name: 'Renamed',
        expectedUpdatedAt: read.updatedAt,
      }),
    ).toMatchObject({ name: 'Renamed' })
    expect(JSON.parse(persisted!.credentials)).toMatchObject({
      apiToken: 'new-access',
      refreshToken: 'new-refresh',
    })
    expect(persisted!.tokenExpiresAt).toBe(freshAt)
  })

  it('hands the pre-refresh status to the token check while persisting the verdict', async () => {
    const h = await sqliteHarness()
    const expiredAt = new Date(Date.now() - 60_000).toISOString()
    await h.adapter.createConnection(
      write({
        id: 'c-due',
        credentials: JSON.stringify({
          authKind: 'oauth',
          accountId: 'a'.repeat(32),
          apiToken: 'old-access',
          refreshToken: 'old-refresh',
          expiresAt: expiredAt,
        }),
        token: { status: 'active', expiresAt: expiredAt, checkedAt: T0 },
      }),
    )
    const adapter = new DrizzleDatabaseAdapter(h.db, h.schema, {
      dialect: 'sqlite',
      refreshConnection: async () => ({
        credentials: JSON.stringify({
          authKind: 'oauth',
          accountId: 'a'.repeat(32),
          apiToken: 'old-access',
          refreshToken: 'old-refresh',
          expiresAt: expiredAt,
        }),
        facts: { accountSuffix: 'aaaa', authKind: 'oauth' as const, canDeploy: true },
        token: { status: 'invalid' as const, expiresAt: null, checkedAt: NOW },
      }),
    })

    const [due] = await adapter.connectionsDueForTokenCheck('cloudflare', NOW, 10)
    expect(due?.tokenStatus).toBe('active')
    expect((await h.adapter.getProviderConnectionById('c-due'))?.tokenStatus).toBe('invalid')
  })

  it('leaves the row alone when the refresher has nothing to do', async () => {
    const h = await sqliteHarness()
    await h.adapter.createConnection(write({ id: 'c-plain' }))
    const refresh = vi.fn(async () => null)
    const adapter = new DrizzleDatabaseAdapter(h.db, h.schema, {
      dialect: 'sqlite',
      refreshConnection: refresh,
    })
    const read = await adapter.getConnectionForDeploy('c-plain', 'org-acme', 'p-101', 'wf-sync')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(read!.connection.credentials).toBe(CREDS)
  })

  it('never refreshes for a read that manages the connection itself', async () => {
    const h = await sqliteHarness()
    await seed(h)
    await h.adapter.createConnection(write({ id: 'c-plain' }))
    await h.adapter.createProjectConnection({
      id: 'c-own',
      projectId: 'p-101',
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name: 'Own',
      credentials: CREDS,
      makeDefault: true,
    })
    const refresh = vi.fn(async () => null)
    const adapter = new DrizzleDatabaseAdapter(h.db, h.schema, {
      dialect: 'sqlite',
      refreshConnection: refresh,
    })
    // What a token replacement, a reconnect and an ownership check read.
    expect((await adapter.getProviderConnectionById('c-plain', 'org-acme'))?.credentials).toBe(
      CREDS,
    )
    expect((await adapter.getProjectOwnedConnection('c-own', 'p-101'))?.credentials).toBe(CREDS)
    expect(await adapter.getConnectionPlace('c-own', 'org-acme')).toEqual({
      id: 'c-own',
      provider: 'cloudflare',
      name: 'Own',
      projectId: 'p-101',
      updatedAt: expect.any(String),
    })
    expect(refresh).not.toHaveBeenCalled()
  })
})
