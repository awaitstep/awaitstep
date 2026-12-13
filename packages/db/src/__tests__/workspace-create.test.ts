import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// A workspace created with its first people is one unit, written only while
// every one of them is in the project's organization.

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('creating a workspace with people on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    // A plain member of Acme, with nothing in Project 101 yet.
    await h.db.insert(h.schema.user).values({
      id: 'u-zed',
      name: 'Zed Abara',
      email: 'zed@acme.test',
      emailVerified: true,
      createdAt: T0,
      updatedAt: T0,
    })
    await h.db.insert(h.schema.member).values({
      id: 'm-zed',
      userId: 'u-zed',
      organizationId: 'org-acme',
      role: 'member',
      createdAt: T0,
    })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const create = (slug: string, members: { userId: string; role: 'editor' | 'admin' }[]) =>
    h.adapter.createWorkspace(
      { id: `new-${slug}`, projectId: 'p-101', name: slug, slug, createdBy: 'u-ama' },
      members,
    )
  const written = async (slug: string) => ({
    workspace: await h.count('workspaces', `id = 'new-${slug}'`),
    members: await h.count('workspace_members', `workspace_id = 'new-${slug}'`),
  })

  it('writes the workspace with the rows that add to what its people already have', async () => {
    // Ben administers the organization: a row would give him nothing.
    const created = await create('new', [
      { userId: 'u-zed', role: 'editor' },
      { userId: 'u-ben', role: 'admin' },
    ])
    expect(created).toMatchObject({ id: 'new-new', slug: 'new', projectId: 'p-101' })
    expect(await written('new')).toEqual({ workspace: 1, members: 1 })
    expect(await h.count('workspace_members', "user_id = 'u-zed' AND role = 'editor'")).toBe(1)
  })

  it.each<[string, string, string]>([
    ['someone named is not in the organization', 'out', 'u-cleo'],
    ['someone named does not exist', 'none', 'u-nobody'],
    ['the slug is taken', 'sales', 'u-zed'],
  ])('writes nothing at all when %s', async (_what, slug, userId) => {
    const before = await h.count('workspace_members')
    expect(
      await create(slug, [
        { userId: 'u-zed', role: 'editor' },
        ...(userId === 'u-zed' ? [] : [{ userId, role: 'editor' as const }]),
      ]),
    ).toBeNull()
    expect(await h.count('workspaces', `id = 'new-${slug}'`)).toBe(0)
    expect(await h.count('workspace_members')).toBe(before)
  })
})
