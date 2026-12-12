import { describe, it, expect, beforeEach, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { eq, sql } from 'drizzle-orm'
import {
  type Harness,
  T0,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// Sharing a workflow to its project (B6), on both dialects. The seed's Project
// 101 has Sales (Lead enrichment v2 deployed, CRM sync, Webhook relay, Draft)
// and Ops; Ama owns Acme, Ben is its admin, Dee is a plain member with a
// grant on Ops only, so Sales is hidden from her.

const ACME = { projectId: 'p-101', organizationId: 'org-acme' }

async function addDee(h: Harness) {
  const s = h.schema
  await h.db.insert(s.user).values({
    id: 'u-dee',
    name: 'Dee Lane',
    email: 'dee@acme.test',
    emailVerified: true,
    createdAt: T0,
    updatedAt: T0,
  })
  await h.db.insert(s.member).values({
    id: 'm-5',
    userId: 'u-dee',
    organizationId: 'org-acme',
    role: 'member',
    createdAt: T0,
  })
  await h.db
    .insert(s.workspaceMembers)
    .values({ id: 'wm-dee', workspaceId: 'ws-ops', userId: 'u-dee', role: 'editor', createdAt: T0 })
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
])('shared workflows on %s', (_dialect, create) => {
  let h: Harness

  beforeEach(async () => {
    h = await create()
    await seed(h)
    await seedDeployAccount(h)
  })

  describe('setWorkflowShared', () => {
    it('shares with the sharer’s name, and sharing again keeps the first sharer and time', async () => {
      const first = await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', true)
      expect(first).toMatchObject({ sharedBy: 'u-ama', sharedByName: 'Ama Mensah', changed: true })
      expect(first!.sharedAt).not.toBeNull()

      const again = await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ben', true)
      expect(again).toEqual({ ...first, changed: false })
    })

    it('unshares, and unsharing again is a no-op', async () => {
      await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', true)
      const off = { sharedBy: null, sharedAt: null, sharedByName: null }
      expect(await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', false)).toEqual({
        ...off,
        changed: true,
      })
      expect(await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', false)).toEqual({
        ...off,
        changed: false,
      })
    })

    it('changes nothing once the workflow has left the workspace the caller was judged on', async () => {
      await h.adapter.moveWorkflowsToWorkspace('ws-sales', 'ws-ops', ['wf-enrich'], 'u-ama')
      expect(await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', true)).toBeNull()
      expect(await h.count('workflows', 'shared_at is not null')).toBe(0)
    })

    it('names nobody once the sharer has left the organization', async () => {
      await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-cleo', true)
      const listed = await h.adapter.listWorkflowsWithStatus('p-101', undefined, {
        workspaceId: 'ws-sales',
      })
      const enrich = listed.data.find((w) => w.id === 'wf-enrich')!
      expect(enrich).toMatchObject({ sharedBy: 'u-cleo', sharedByName: null })
    })
  })

  describe('the workspace list and counts', () => {
    it('carries the share on each row and counts it on the workspace', async () => {
      await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', true)
      await h.adapter.setWorkflowShared('wf-fn', 'ws-sales', 'u-ben', true)
      const listed = await h.adapter.listWorkflowsWithStatus('p-101', undefined, {
        workspaceId: 'ws-sales',
      })
      const byId = new Map(listed.data.map((w) => [w.id, w]))
      expect(byId.get('wf-enrich')).toMatchObject({ sharedBy: 'u-ama', sharedByName: 'Ama Mensah' })
      expect(byId.get('wf-fn')).toMatchObject({ sharedBy: 'u-ben', sharedByName: 'Ben Okoro' })
      expect(byId.get('wf-sync')).toMatchObject({
        sharedBy: null,
        sharedAt: null,
        sharedByName: null,
      })

      const workspaces = await h.adapter.listWorkspacesByProject('p-101', 'u-ama')
      expect(workspaces.map((w) => [w.slug, w.counts.sharedOut])).toEqual([
        ['sales', 2],
        ['ops', 0],
      ])
    })
  })

  describe('listSharedWorkflows', () => {
    beforeEach(async () => {
      await addDee(h)
      await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', true)
      await h.adapter.setWorkflowShared('wf-fn', 'ws-sales', 'u-ama', true)
      await h.adapter.createWorkflow({
        id: 'wf-ops',
        projectId: 'p-101',
        workspaceId: 'ws-ops',
        createdBy: 'u-dee',
        name: 'Ops report',
      })
      await h.adapter.setWorkflowShared('wf-ops', 'ws-ops', 'u-dee', true)
      // Another project's share never shows in Project 101.
      await h.adapter.setWorkflowShared('wf-202', 'ws-202', 'u-ama', true)
    })

    it('lists the project’s shared items, newest share first, with where each comes from', async () => {
      const page = await h.adapter.listSharedWorkflows({ ...ACME, viewer: 'u-ama' })
      expect(page.data.map((r) => r.id).sort()).toEqual(['wf-enrich', 'wf-fn', 'wf-ops'])
      const enrich = page.data.find((r) => r.id === 'wf-enrich')!
      expect(enrich).toMatchObject({
        name: 'Lead enrichment',
        kind: 'workflow',
        deployedVersion: 2,
        sharedBy: 'u-ama',
        sharedByName: 'Ama Mensah',
        from: { id: 'ws-sales', slug: 'sales', name: 'Sales', colour: 'blue' },
        viewerRole: 'admin',
      })
      const shared = page.data.map((r) => r.sharedAt)
      expect([...shared].sort().reverse()).toEqual(shared)
    })

    it('still names the deployed number once that version is deleted', async () => {
      await h.db
        .delete(h.schema.workflowVersions)
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-2'))
      const page = await h.adapter.listSharedWorkflows({ ...ACME, viewer: 'u-ama' })
      expect(page.data.find((r) => r.id === 'wf-enrich')?.deployedVersion).toBe(2)
    })

    it('names a workspace hidden from the viewer, with no role there', async () => {
      const page = await h.adapter.listSharedWorkflows({ ...ACME, viewer: 'u-dee' })
      const roles = Object.fromEntries(page.data.map((r) => [r.id, [r.from.name, r.viewerRole]]))
      expect(roles).toEqual({
        'wf-enrich': ['Sales', null],
        'wf-fn': ['Sales', null],
        'wf-ops': ['Ops', 'editor'],
      })
    })

    it('leaves out one workspace’s own items, and filters by kind', async () => {
      const others = await h.adapter.listSharedWorkflows({
        ...ACME,
        viewer: 'u-dee',
        exceptWorkspaceId: 'ws-ops',
      })
      expect(others.data.map((r) => r.id).sort()).toEqual(['wf-enrich', 'wf-fn'])
      const functions = await h.adapter.listSharedWorkflows({
        ...ACME,
        viewer: 'u-ama',
        kind: 'script',
      })
      expect(functions.data.map((r) => r.id)).toEqual(['wf-fn'])
    })

    it('pages by share time with a cursor', async () => {
      const first = await h.adapter.listSharedWorkflows({ ...ACME, viewer: 'u-ama' }, { limit: 2 })
      expect(first.data).toHaveLength(2)
      expect(first.nextCursor).toBeTruthy()
      const second = await h.adapter.listSharedWorkflows(
        { ...ACME, viewer: 'u-ama' },
        { limit: 2, cursor: first.nextCursor! },
      )
      const ids = [...first.data, ...second.data].map((r) => r.id)
      expect(ids.sort()).toEqual(['wf-enrich', 'wf-fn', 'wf-ops'])
      expect(second.nextCursor).toBeFalsy()
    })

    it('breaks a tie on share time by id, so paging never skips or repeats a row', async () => {
      await h.db
        .update(h.schema.workflows)
        .set({ sharedAt: '2026-10-29T10:00:00.000Z' })
        .where(sql`${h.schema.workflows.sharedAt} is not null`)
      const seen: string[] = []
      let cursor: string | undefined
      do {
        const page = await h.adapter.listSharedWorkflows(
          { ...ACME, viewer: 'u-ama' },
          { limit: 1, cursor },
        )
        seen.push(...page.data.map((r) => r.id))
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      expect(seen).toEqual(['wf-ops', 'wf-fn', 'wf-enrich'])
    })
  })

  describe('moves', () => {
    beforeEach(async () => {
      await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', true)
    })

    it('keeps the share when the workflow moves to another workspace in the project', async () => {
      expect(
        await h.adapter.moveWorkflowsToWorkspace('ws-sales', 'ws-ops', ['wf-enrich'], 'u-ama'),
      ).toEqual([{ id: 'wf-enrich', name: 'Lead enrichment', movedTo: 'Ops' }])
      const page = await h.adapter.listSharedWorkflows({ ...ACME, viewer: 'u-ama' })
      expect(page.data.map((r) => [r.id, r.from.slug])).toEqual([['wf-enrich', 'ops']])
    })
  })
  describe('listUnreachableCallTargets', () => {
    const unreachable = async (from: string, names: string[]) =>
      (await h.adapter.listUnreachableCallTargets(from, 'org-acme', names)).unreachable

    beforeEach(async () => {
      const s = h.schema
      await h.db.insert(s.workflows).values({
        id: 'wf-ops',
        projectId: 'p-101',
        workspaceId: 'ws-ops',
        createdBy: 'u-ama',
        name: 'Ops flow',
        createdAt: T0,
        updatedAt: T0,
      })
    })

    it('lets workflows of one workspace call each other, both ways', async () => {
      expect(await unreachable('wf-enrich', ['wf-sync', 'wf-fn', 'wf-enrich'])).toEqual([])
      expect(await unreachable('wf-sync', ['wf-enrich'])).toEqual([])
    })

    it('refuses another workspace’s workflow until it is shared, and never the way back', async () => {
      expect(await unreachable('wf-enrich', ['wf-ops'])).toEqual(['wf-ops'])
      await h.adapter.setWorkflowShared('wf-ops', 'ws-ops', 'u-ama', true)
      expect(await unreachable('wf-enrich', ['wf-ops'])).toEqual([])
      // Shared, it still cannot call into the workspaces that call it.
      expect(await unreachable('wf-ops', ['wf-enrich', 'wf-sync'])).toEqual([
        'wf-enrich',
        'wf-sync',
      ])
      await h.adapter.setWorkflowShared('wf-ops', 'ws-ops', 'u-ama', false)
      expect(await unreachable('wf-enrich', ['wf-ops'])).toEqual(['wf-ops'])
    })

    it('refuses another project’s workflow, shared or not', async () => {
      expect(await unreachable('wf-enrich', ['wf-202'])).toEqual(['wf-202'])
      await h.adapter.setWorkflowShared('wf-202', 'ws-202', 'u-ama', true)
      expect(await unreachable('wf-enrich', ['wf-202', 'wf-sync'])).toEqual(['wf-202'])
      expect(await unreachable('wf-202', ['wf-enrich'])).toEqual(['wf-enrich'])
    })

    it('knows a target by what it is deployed as, not only by its id', async () => {
      // d-2 is wf-enrich's live deployment; d-3 is wf-sync's failed one.
      expect(await unreachable('wf-ops', ['d-2', 'd-3', 'd-2'])).toEqual(['d-2'])
      expect(await unreachable('wf-sync', ['d-2'])).toEqual([])
    })

    it('never goes by a display name, which another project may use too', async () => {
      await h.db
        .update(h.schema.deployments)
        .set({ deployedName: 'orders' })
        .where(eq(h.schema.deployments.id, 'd-2'))
      expect(await unreachable('wf-202', ['orders'])).toEqual([])
    })

    it('lets a name through when something within reach answers to it too', async () => {
      // The same deployed name on a workflow of another project and on one of its own workspace.
      await h.db.insert(h.schema.deployments).values({
        id: 'd-far',
        workflowId: 'wf-202',
        serviceName: 'shared-name',
        status: 'success',
        createdAt: T0,
        updatedAt: T0,
      })
      expect(await unreachable('wf-enrich', ['shared-name'])).toEqual(['shared-name'])
      await h.db.insert(h.schema.deployments).values({
        id: 'd-near',
        workflowId: 'wf-sync',
        serviceName: 'shared-name',
        status: 'success',
        createdAt: T0,
        updatedAt: T0,
      })
      expect(await unreachable('wf-enrich', ['shared-name'])).toEqual([])
    })

    it('knows a name in any case: the Worker a deploy names is lowercased', async () => {
      await h.db.insert(h.schema.deployments).values({
        id: 'd-far',
        workflowId: 'wf-202',
        serviceName: 'awaitstep-wf-202',
        status: 'success',
        createdAt: T0,
        updatedAt: T0,
      })
      expect(await unreachable('wf-enrich', ['WF-202', 'AwaitStep-WF-202', 'D-2'])).toEqual([
        'WF-202',
        'AwaitStep-WF-202',
      ])
      expect(
        (await h.adapter.listUnreachableCallTargets('wf-enrich', 'org-acme', ['WF-SYNC'])).unknown,
      ).toEqual([])
    })

    it('says which names are no workflow of the organization, apart from those out of reach', async () => {
      // wf-g is another organization's: unknown here, as a Worker deployed elsewhere is.
      expect(
        await h.adapter.listUnreachableCallTargets('wf-enrich', 'org-acme', [
          'some-other-worker',
          'wf-g',
          'wf-sync',
          'd-2',
          'wf-202',
        ]),
      ).toMatchObject({
        unreachable: ['wf-202'],
        unknown: ['some-other-worker', 'wf-g'],
        // What wf-enrich itself is deployed as.
        self: ['d-2'],
      })
      expect(await unreachable('wf-enrich', [])).toEqual([])
    })

    // A Call Workflow picking a function, or the other way round, is refused by what this says.
    it('names each asked id with its kind, and only ids', async () => {
      await h.db.insert(h.schema.deployments).values([
        { id: 'd-sync', workflowId: 'wf-sync', serviceName: 'awaitstep-sync', status: 'success', createdAt: T0, updatedAt: T0 }, // prettier-ignore
      ])
      const { ids } = await h.adapter.listUnreachableCallTargets('wf-enrich', 'org-acme', [
        'wf-fn',
        'wf-ops',
        'awaitstep-sync',
        'wf-nope',
      ])
      expect(ids.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
        { id: 'wf-fn', name: 'Webhook relay', kind: 'script' },
        { id: 'wf-ops', name: 'Ops flow', kind: 'workflow' },
      ])
    })

    // A workflow that calls itself starts another run with every run, and nothing stops it.
    it('says which names are the caller itself, by id or by what it is deployed as', async () => {
      await h.db.insert(h.schema.deployments).values([
        { id: 'd-self', workflowId: 'wf-enrich', serviceName: 'awaitstep-enrich', status: 'success', createdAt: T0, updatedAt: T0 }, // prettier-ignore
        { id: 'd-both-1', workflowId: 'wf-enrich', serviceName: 'two-answer', status: 'success', createdAt: T0, updatedAt: T0 }, // prettier-ignore
        { id: 'd-both-2', workflowId: 'wf-sync', serviceName: 'two-answer', status: 'success', createdAt: T0, updatedAt: T0 }, // prettier-ignore
      ])
      const { self, unreachable: out } = await h.adapter.listUnreachableCallTargets(
        'wf-enrich',
        'org-acme',
        ['WF-Enrich', 'awaitstep-enrich', 'two-answer', 'wf-sync'],
      )
      // A name another workflow answers to as well may be that one.
      expect(self).toEqual(['WF-Enrich', 'awaitstep-enrich'])
      expect(out).toEqual([])
    })
  })
})
