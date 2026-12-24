import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { eq } from 'drizzle-orm'
import {
  type Harness,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// The workflow's version is ours (its latest save); which version went to which
// account is a record that outlives deleting the version. And the newest three
// versions stay, so a bad deploy can always be rolled back.

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('version records on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  async function deleteVersion(id: string) {
    await h.db.delete(h.schema.workflowVersions).where(eq(h.schema.workflowVersions.id, id))
  }

  describe('once a deployed version is deleted', () => {
    it('the deployments list still names its number, with no version to roll back to', async () => {
      await deleteVersion('v-enrich-1')
      const { data } = await h.adapter.listDeploymentsByWorkflow('wf-enrich')
      expect(data.map((d) => [d.id, d.version, d.versionId])).toEqual([
        ['d-2', 2, 'v-enrich-2'],
        ['d-1', 1, null],
      ])
    })

    it('the project’s deployments list shows each row as the workflow’s own list does', async () => {
      await deleteVersion('v-enrich-1')
      const own = await h.adapter.listDeploymentsByWorkflow('wf-enrich')
      const project = await h.adapter.listRecentDeploymentsByProject('p-101')
      expect(project.data.filter((d) => d.workflowId === 'wf-enrich')).toEqual(own.data)
      expect(Object.keys(project.data[0]!).sort()).toEqual([
        'cancelledByName',
        'connectionId',
        'connectionName',
        'createdAt',
        'createdByName',
        'error',
        'id',
        'serviceName',
        'startedAt',
        'status',
        'takenDownAt',
        'version',
        'versionId',
        'versionLocked',
        'workflowId',
      ])
      expect(project.data.map((d) => [d.id, d.version])).toEqual([
        ['d-3', 1],
        ['d-2', 2],
        ['d-1', 1],
      ])
    })

    it('the project’s deployments list keeps to the workspaces its reader can open', async () => {
      const all = await h.adapter.listRecentDeploymentsByProject('p-101', undefined, 'u-ama')
      expect(all.data.map((d) => d.id)).toEqual(['d-3', 'd-2', 'd-1'])
      const none = await h.adapter.listRecentDeploymentsByProject('p-101', undefined, 'u-cleo')
      expect(none.data).toEqual([])
      const ops = await h.adapter.listRecentDeploymentsByProject(
        'p-101',
        undefined,
        'u-ama',
        'ws-ops',
      )
      expect(ops.data).toEqual([])
    })

    it('the workflow list still names the deployed number', async () => {
      await h.adapter.createConnection({
        id: 'c-1',
        organizationId: 'org-acme',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name: 'Prod',
        credentials: '{}',
      })
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await deleteVersion('v-enrich-2')
      const { data } = await h.adapter.listWorkflowsWithStatus('p-101')
      expect(data.find((w) => w.id === 'wf-enrich')?.deployedVersion).toBe(2)
    })

    it('a trigger there still gets the number', async () => {
      await h.adapter.createConnection({
        id: 'c-1',
        organizationId: 'org-acme',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name: 'Prod',
        credentials: '{}',
      })
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      await deleteVersion('v-enrich-2')
      const deployed = await h.adapter.getConnectionDeployedWith('c-1', 'org-acme', 'wf-enrich')
      expect([deployed?.deployedVersionId, deployed?.deployedVersionNumber]).toEqual([null, 2])
    })
  })

  describe('what decides whether a version may be deleted', () => {
    beforeEach(async () => {
      await h.db.insert(h.schema.workflowVersions).values(
        [3, 4, 5].map((n) => ({
          id: `v-enrich-${n}`,
          workflowId: 'wf-enrich',
          version: n,
          ir: '{}',
          createdAt: T0,
        })),
      )
      await h.db
        .update(h.schema.workflows)
        .set({ currentVersionId: 'v-enrich-5' })
        .where(eq(h.schema.workflows.id, 'wf-enrich'))
      await h.adapter.createConnection({
        id: 'c-1',
        organizationId: 'org-acme',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name: 'Prod',
        credentials: '{}',
      })
      await h.db
        .update(h.schema.deployments)
        .set({ connectionId: 'c-1' })
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
    })

    it('counts the newer versions and knows the current and the live one', async () => {
      // d-2 (v2) replaced d-1 (v1) on the account.
      const check = (id: string) => h.adapter.getVersionDeleteCheck(id, 'wf-enrich')
      expect(await check('v-enrich-1')).toEqual({
        version: 1,
        locked: false,
        newerVersions: 4,
        isCurrent: false,
        isLive: false,
      })
      expect(await check('v-enrich-2')).toMatchObject({ newerVersions: 3, isLive: true })
      expect(await check('v-enrich-3')).toMatchObject({ newerVersions: 2, isLive: false })
      expect(await check('v-enrich-5')).toMatchObject({ newerVersions: 0, isCurrent: true })
    })

    it('deletes a version only while every rule lets it go, in the delete itself', async () => {
      const remove = (id: string, workflow = 'wf-enrich') =>
        h.adapter.deleteVersionIfAllowed(id, workflow, 3)
      // Live on the account, too new to drop, and the current one: each stays.
      expect(await remove('v-enrich-2')).toBeNull()
      expect(await remove('v-enrich-3')).toBeNull()
      expect(await remove('v-enrich-5')).toBeNull()
      // Another workflow's version is not this one's to delete.
      expect(await remove('v-enrich-1', 'wf-sync')).toBeNull()
      await h.db
        .update(h.schema.workflowVersions)
        .set({ locked: 1 })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      expect(await remove('v-enrich-1')).toBeNull()
      expect(await h.count('workflow_versions', "workflow_id = 'wf-enrich'")).toBe(5)

      await h.db
        .update(h.schema.workflowVersions)
        .set({ locked: 0 })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      if (h.queries) h.queries.length = 0
      expect(await remove('v-enrich-1')).toBe(1)
      if (h.queries) {
        // The workflow's row is held first, so a deploy being recorded and this delete take turns.
        expect(h.queries.map((query) => query.split(' ')[0])).toEqual(['select', 'delete'])
        expect(h.queries[0]).toMatch(/from "workflows".* for no key update/)
      }
      expect(await h.count('workflow_versions', "id = 'v-enrich-1'")).toBe(0)
      // Gone: a second delete finds nothing.
      expect(await remove('v-enrich-1')).toBeNull()
    })

    it('sees a lock, and answers null for another workflow’s version', async () => {
      await h.db
        .update(h.schema.workflowVersions)
        .set({ locked: 1 })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      expect((await h.adapter.getVersionDeleteCheck('v-enrich-1', 'wf-enrich'))?.locked).toBe(true)
      expect(await h.adapter.getVersionDeleteCheck('v-sync-1', 'wf-enrich')).toBeNull()
    })
  })
})
