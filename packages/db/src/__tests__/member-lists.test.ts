import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PaginatedResult, PaginationParams } from '../pagination.js'
import {
  type Harness,
  d1Harness,
  NOW,
  OLD,
  pgHarness,
  seed,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const AT = NOW.toISOString()
const LATER = '2026-12-01T00:00:00.000Z'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('the members pages’ lists on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  // Dan: a project member, with a Sales grant the project already covers.
  // Dee: a project member made admin of Sales. Eve: a Sales viewer. Gus: an Ops
  // editor. Fay: in the organization with no grant.
  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    const s = h.schema
    const at = { createdAt: T0, updatedAt: T0 }
    for (const [id, name] of [
      ['u-dan', 'Dan Kim'],
      ['u-dee', 'Dan Kim'],
      ['u-eve', 'Eve Park'],
      ['u-fay', 'Fay Lund'],
      ['u-gus', 'Gus Roy'],
    ] as const) {
      await h.db
        .insert(s.user)
        .values({ id, name, email: `${id}@acme.test`, emailVerified: true, ...at })
      await h.db.insert(s.member).values({
        id: `m-${id}`,
        userId: id,
        organizationId: 'org-acme',
        role: 'member',
        createdAt: T0,
      })
    }
    await h.db.insert(s.projectMembers).values([
      { projectId: 'p-101', userId: 'u-dan', role: 'member', createdAt: T0 },
      { projectId: 'p-101', userId: 'u-dee', role: 'member', createdAt: T0 },
    ])
    await h.db.insert(s.workspaceMembers).values([
      { workspaceId: 'ws-sales', userId: 'u-dan', role: 'viewer', createdAt: T0 },
      { workspaceId: 'ws-sales', userId: 'u-dee', role: 'admin', createdAt: T0 },
      { workspaceId: 'ws-sales', userId: 'u-eve', role: 'viewer', createdAt: T0 },
      { workspaceId: 'ws-ops', userId: 'u-eve', role: 'editor', createdAt: T0 },
      { workspaceId: 'ws-ops', userId: 'u-gus', role: 'editor', createdAt: T0 },
    ])
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  type Read<Row> = (page?: PaginationParams) => Promise<PaginatedResult<Row>>
  const ids = (page: PaginatedResult<{ id: string }>) => page.data.map((row) => row.id)
  async function walk(read: Read<{ id: string }>): Promise<string[][]> {
    const pages: string[][] = []
    let cursor: string | undefined
    do {
      const page = await read({ limit: 2, cursor })
      pages.push(ids(page))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return pages
  }

  it('lists everyone to an organization admin, by name then id, a page at a time', async () => {
    const pages = await walk((page) =>
      h.adapter.pageOrgMembers('org-acme', 'u-ama', { ...page, seeAll: true }),
    )
    expect(pages).toEqual([['u-ama', 'u-ben'], ['u-dan', 'u-dee'], ['u-eve', 'u-fay'], ['u-gus']])
  })

  it('gives each person’s places, and only those the viewer can open', async () => {
    const places = async (viewer: string, person: string) => {
      const page = await h.adapter.pageOrgMembers('org-acme', viewer, { seeAll: true })
      return page.data
        .find((row) => row.id === person)!
        .places.map((place) => [place.projectId, place.workspaceId, place.role])
    }
    expect(await places('u-ama', 'u-eve')).toEqual([
      ['p-101', 'ws-ops', 'editor'],
      ['p-101', 'ws-sales', 'viewer'],
    ])
    expect(await places('u-gus', 'u-eve')).toEqual([['p-101', 'ws-ops', 'editor']])
  })

  it('lists a member only the people they share a place with', async () => {
    const of = async (viewer: string) =>
      ids(await h.adapter.pageOrgMembers('org-acme', viewer, { seeAll: false }))
    expect(await of('u-gus')).toContain('u-eve')
    expect(await of('u-gus')).not.toContain('u-fay')
    expect(await of('u-fay')).not.toContain('u-eve')
    expect(
      await h.adapter
        .listOrgMembers('org-acme', 'u-gus', { seeAll: false })
        .then((rows) => rows.map((row) => row.id).sort()),
    ).toEqual((await of('u-gus')).sort())
  })

  it('splits a project’s people by how much of it they open', async () => {
    expect(await walk((page) => h.adapter.pageProjectWide('p-101', page))).toEqual([
      ['u-ama', 'u-ben'],
      ['u-dan', 'u-dee'],
    ])
    const only = await h.adapter.pageProjectWorkspaceOnly('p-101', 'u-ama')
    expect(only.data.map((row) => [row.id, row.workspaces.map((w) => [w.id, w.role])])).toEqual([
      [
        'u-eve',
        [
          ['ws-sales', 'viewer'],
          ['ws-ops', 'editor'],
        ],
      ],
      ['u-gus', [['ws-ops', 'editor']]],
    ])
    expect(ids(await h.adapter.pageProjectWide('p-202'))).toEqual(['u-ama', 'u-ben'])
    expect(ids(await h.adapter.pageProjectWorkspaceOnly('p-202', 'u-ama'))).toEqual([])
  })

  it('keeps workspaces the viewer can’t open out of the list', async () => {
    const only = await h.adapter.pageProjectWorkspaceOnly('p-101', 'u-gus')
    expect(only.data.map((row) => [row.id, row.workspaces.map((w) => w.id)])).toEqual([
      ['u-eve', ['ws-ops']],
      ['u-gus', ['ws-ops']],
    ])
  })

  it('splits a workspace’s people by where their role comes from', async () => {
    const own = await h.adapter.pageWorkspaceMembers('ws-sales', 'own')
    expect(own.data.map((row) => [row.id, row.workspaceGrant, row.projectGrant])).toEqual([
      ['u-dee', 'admin', 'member'],
      ['u-eve', 'viewer', null],
    ])
    expect(
      await walk((page) => h.adapter.pageWorkspaceMembers('ws-sales', 'inherited', page)),
    ).toEqual([['u-ama', 'u-ben'], ['u-dan']])
    const everyone = await h.adapter.listWorkspacePeople('ws-sales')
    expect(everyone.map((row) => row.id).sort()).toEqual(
      ['u-ama', 'u-ben', 'u-dan', 'u-dee', 'u-eve'].sort(),
    )
  })

  it('reads when each person was last active', async () => {
    await h.db.insert(h.schema.session).values([
      { id: 's-1', token: 't-1', userId: 'u-eve', expiresAt: LATER, createdAt: T0, updatedAt: T0 },
      { id: 's-2', token: 't-2', userId: 'u-eve', expiresAt: LATER, createdAt: T0, updatedAt: AT },
    ])
    const own = await h.adapter.pageWorkspaceMembers('ws-sales', 'own')
    expect(own.data.map((row) => row.lastActiveAt)).toEqual([null, AT])
  })

  it('pages the open invitations, newest first', async () => {
    const invite = (id: string, createdAt: string, over: object = {}) => ({
      id,
      organizationId: 'org-acme',
      email: `${id}@acme.test`,
      role: 'member',
      status: 'pending',
      inviterId: 'u-ama',
      expiresAt: LATER,
      createdAt,
      ...over,
    })
    await h.db
      .insert(h.schema.invitation)
      .values([
        invite('i-1', T0),
        invite('i-2', AT),
        invite('i-3', AT),
        invite('i-gone', AT, { expiresAt: OLD }),
        invite('i-done', AT, { status: 'accepted' }),
        invite('i-other', AT, { organizationId: 'org-globex' }),
      ])
    expect(await walk((page) => h.adapter.pageInvitations('org-acme', 'u-ama', AT, page))).toEqual([
      ['i-2', 'i-3'],
      ['i-1'],
    ])
    const rows = await h.adapter.listInvitations('org-acme', 'u-ama', AT)
    expect(rows.map((row) => row.id)).toEqual(['i-2', 'i-3', 'i-1'])
  })
})
