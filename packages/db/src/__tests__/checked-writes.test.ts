import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// Writes that carry their own checks: the statement decides, so no read is
// made before it and none after it. A workspace move checks the target and
// the mover's role there; a version's lock checks whose version it is.

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
] as const)('writes that check for themselves on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('moves workflows only for someone who may edit in the target, checked by the move itself', async () => {
    const s = h.schema
    const at = { createdAt: T0, updatedAt: T0 }
    const person = (id: string) => ({
      id,
      name: id,
      email: `${id}@acme.test`,
      emailVerified: true,
      ...at,
    })
    await h.db.insert(s.user).values([person('u-viewer'), person('u-editor'), person('u-none')])
    await h.db.insert(s.member).values(
      ['u-viewer', 'u-editor', 'u-none'].map((userId) => ({
        id: `m-${userId}`,
        userId,
        organizationId: 'org-acme',
        role: 'member',
        createdAt: T0,
      })),
    )
    await h.db.insert(s.workspaceMembers).values([
      // Admin of the source, a viewer of the target: the target decides.
      { workspaceId: 'ws-sales', userId: 'u-viewer', role: 'admin', createdAt: T0 },
      { workspaceId: 'ws-ops', userId: 'u-viewer', role: 'viewer', createdAt: T0 },
      { workspaceId: 'ws-ops', userId: 'u-editor', role: 'editor', createdAt: T0 },
    ])
    const move = (movedBy: string) =>
      h.adapter.moveWorkflowsToWorkspace('ws-sales', 'ws-ops', ['wf-enrich'], movedBy)

    // A viewer there, someone with no role there, another organization's owner, nobody.
    for (const movedBy of ['u-viewer', 'u-none', 'u-cleo', 'u-nobody']) {
      expect(await move(movedBy)).toEqual([])
    }
    expect(await h.count('workflows', "workspace_id = 'ws-ops'")).toBe(0)

    expect(await move('u-editor')).toEqual([
      { id: 'wf-enrich', name: 'Lead enrichment', movedTo: 'Ops' },
    ])
    expect(await h.count('workflows', "workspace_id = 'ws-ops'")).toBe(1)
  })

  it('reads a version only through its own workflow', async () => {
    expect(await h.adapter.getWorkflowVersion('wf-enrich', 'v-enrich-1')).toMatchObject({
      id: 'v-enrich-1',
      workflowId: 'wf-enrich',
    })
    // Another workflow's version is not found, by the read itself.
    expect(await h.adapter.getWorkflowVersion('wf-sync', 'v-enrich-1')).toBeNull()
    expect(await h.adapter.getWorkflowVersion('wf-enrich', 'nope')).toBeNull()
  })

  describe('setVersionLocked', () => {
    it('locks and unlocks in one statement, answering the version without its graph', async () => {
      expect(await h.adapter.setVersionLocked('v-enrich-1', 'wf-enrich', true)).toEqual({
        id: 'v-enrich-1',
        workflowId: 'wf-enrich',
        version: 1,
        locked: 1,
        createdAt: T0,
      })
      expect((await h.adapter.getWorkflowVersion('wf-enrich', 'v-enrich-1'))!.locked).toBe(1)
      expect(await h.adapter.setVersionLocked('v-enrich-1', 'wf-enrich', false)).toMatchObject({
        locked: 0,
      })
    })

    it('touches nothing of a version that is another workflow’s, or not there', async () => {
      expect(await h.adapter.setVersionLocked('v-enrich-1', 'wf-sync', true)).toBeNull()
      expect(await h.adapter.setVersionLocked('v-nowhere', 'wf-enrich', true)).toBeNull()
      expect(await h.count('workflow_versions', 'locked = 1')).toBe(0)
    })

    it('changes the lock alone: the graph, its saver and its time stay as saved', async () => {
      const before = await h.adapter.getWorkflowVersion('wf-enrich', 'v-enrich-1')
      await h.adapter.setVersionLocked('v-enrich-1', 'wf-enrich', true)
      expect(await h.adapter.getWorkflowVersion('wf-enrich', 'v-enrich-1')).toEqual({
        ...before,
        locked: 1,
      })
    })
  })
})
