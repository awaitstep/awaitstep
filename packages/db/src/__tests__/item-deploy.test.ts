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

// What Deploy, the breadcrumb and the editor's dialogs read of one item.

// wf-enrich, on c-seed: d-1 (v1) then d-2 (v2) live.
describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('an item’s Deploy reads on %s', (_name, makeHarness) => {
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

  async function account(id: string, name: string, organizationId = 'org-acme', added = true) {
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
    if (added) {
      await h.db
        .insert(h.schema.projectConnections)
        .values({ projectId: 'p-101', connectionId: id, createdAt: T0 })
    }
  }

  function current(versionId: string | null) {
    return h.db
      .update(h.schema.workflows)
      .set({ currentVersionId: versionId })
      .where(eq(h.schema.workflows.id, 'wf-enrich'))
  }

  function setOn(connectionId: string, config: string) {
    return h.db.insert(h.schema.deploymentConfigs).values({
      id: `dc-${connectionId}`,
      workflowId: 'wf-enrich',
      connectionId,
      provider: 'cloudflare',
      config,
      updatedAt: T0,
    })
  }

  it('says which version goes out and what each account runs', async () => {
    await current('v-enrich-2')
    expect(await h.adapter.getItemDeploy('wf-enrich', null)).toEqual({
      name: 'Lead enrichment',
      kind: 'workflow',
      version: { id: 'v-enrich-2', number: 2, latest: true, locked: false, draft: false },
      live: [
        {
          accountId: 'c-seed',
          version: 2,
          locked: false,
          deployedAt: '2026-10-22T00:00:00.000Z',
        },
      ],
    })
    expect((await h.adapter.getItemDeploy('wf-enrich', 'v-enrich-1'))!.version).toEqual({
      id: 'v-enrich-1',
      number: 1,
      latest: false,
      locked: false,
      draft: false,
    })
  })

  it('says when the version going out is locked', async () => {
    await current('v-enrich-2')
    await h.db
      .update(h.schema.workflowVersions)
      .set({ locked: 1 })
      .where(eq(h.schema.workflowVersions.id, 'v-enrich-2'))
    expect((await h.adapter.getItemDeploy('wf-enrich', null))!.version?.locked).toBe(true)
  })

  it('calls the latest save a draft until some account runs it', async () => {
    await current('v-enrich-2')
    await h.db.delete(h.schema.deployments).where(eq(h.schema.deployments.id, 'd-2'))
    expect((await h.adapter.getItemDeploy('wf-enrich', null))!.version).toMatchObject({
      draft: true,
    })
  })

  it('finds no version that isn’t the item’s', async () => {
    expect((await h.adapter.getItemDeploy('wf-enrich', 'v-none'))!.version).toBeNull()
    expect(await h.adapter.getItemDeploy('wf-none', null)).toBeNull()
    await h.db.insert(h.schema.workflows).values({
      id: 'wf-other',
      projectId: 'p-101',
      workspaceId: 'ws-sales',
      createdBy: 'u-ama',
      name: 'Other',
      createdAt: T0,
      updatedAt: T0,
    })
    expect((await h.adapter.getItemDeploy('wf-other', 'v-enrich-1'))!.version).toBeNull()
  })

  it('lists where it is live, the newest deploy first', async () => {
    expect(await h.adapter.listItemRunTargets('wf-enrich')).toEqual([
      expect.objectContaining({
        accountId: 'c-seed',
        account: 'Seed account',
        version: 2,
        provider: 'cloudflare',
      }),
    ])
  })

  describe('the account a screen starts on', () => {
    const asked = async (id: string | null) =>
      (await h.adapter.getItemDeployAccount('wf-enrich', { asked: id }))?.accountId ?? null

    it('is the one asked for while the project has it, else the default', async () => {
      await account('c-two', 'Second')
      await account('c-away', 'Not added', 'org-acme', false)
      expect(await asked(null)).toBe('c-seed')
      expect(await asked('c-two')).toBe('c-two')
      expect(await asked('c-away')).toBe('c-seed')
      expect(await asked('c-none')).toBe('c-seed')
    })

    it('is the workspace’s own before the project’s', async () => {
      await account('c-two', 'Second')
      await h.db
        .insert(h.schema.workspaceConnections)
        .values({ workspaceId: 'ws-sales', connectionId: 'c-two', setAt: T0 })
      expect(await asked(null)).toBe('c-two')
    })

    it('is none without a default, unless any will do: live there first', async () => {
      await account('c-a', 'A first by name')
      await h.db.update(h.schema.projectConnections).set({ isDefault: false })
      expect(await asked(null)).toBeNull()
      const any = () => h.adapter.getItemDeployAccount('wf-enrich', { any: true })
      expect((await any())!.accountId).toBe('c-seed')
      await h.db.delete(h.schema.deployments)
      expect((await any())!.accountId).toBe('c-a')
      await h.db.delete(h.schema.projectConnections)
      expect(await any()).toBeNull()
    })

    it('carries the settings of that account alone', async () => {
      await account('c-two', 'Second')
      await setOn('c-two', '{"on":"two"}')
      expect(await h.adapter.getItemDeployAccount('wf-enrich', { asked: 'c-two' })).toEqual({
        accountId: 'c-two',
        account: 'Second',
        provider: 'cloudflare',
        config: '{"on":"two"}',
        legacy: null,
        liveConfig: null,
      })
      expect(
        (await h.adapter.getItemDeployAccount('wf-enrich', { asked: null }))!.config,
      ).toBeNull()
    })

    it('carries what the deploy live on that account went out with, not an older one', async () => {
      await h.db.insert(h.schema.deployments).values([
        {
          id: 'd-older',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-2',
          connectionId: 'c-seed',
          serviceName: 'svc',
          status: 'success',
          configSnapshot: '{"workersDev":true}',
          createdAt: '2026-10-01T00:00:00.000Z',
        },
        {
          id: 'd-newest',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-2',
          connectionId: 'c-seed',
          serviceName: 'svc',
          status: 'success',
          configSnapshot: '{"workersDev":false}',
          createdAt: '2099-01-01T00:00:00.000Z',
        },
        {
          id: 'd-failed',
          workflowId: 'wf-enrich',
          versionId: 'v-enrich-2',
          connectionId: 'c-seed',
          serviceName: 'svc',
          status: 'failed',
          configSnapshot: '{"workersDev":"failed"}',
          createdAt: '2099-02-01T00:00:00.000Z',
        },
      ])
      expect(
        (await h.adapter.getItemDeployAccount('wf-enrich', { asked: 'c-seed' }))!.liveConfig,
      ).toBe('{"workersDev":false}')
    })
  })

  it('reads the latest graph only while no variables are stored', async () => {
    await h.db
      .update(h.schema.workflowVersions)
      .set({ ir: '{"latest":true}' })
      .where(eq(h.schema.workflowVersions.id, 'v-enrich-2'))
    expect(await h.adapter.getItemEnvVars('wf-enrich')).toEqual({
      envVars: null,
      ir: '{"latest":true}',
    })
    const envVars = '[{"name":"REGION","value":"eu"}]'
    await h.db
      .update(h.schema.workflows)
      .set({ envVars })
      .where(eq(h.schema.workflows.id, 'wf-enrich'))
    expect(await h.adapter.getItemEnvVars('wf-enrich')).toEqual({ envVars, ir: null })
  })
})
