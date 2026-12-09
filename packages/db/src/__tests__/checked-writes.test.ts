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
// made before it. A workspace move checks the target and the mover's role there.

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
})
