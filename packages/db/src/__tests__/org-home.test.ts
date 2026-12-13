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

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('the org home’s cards on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }
  const page = (
    query: { search?: string; recent?: string[]; cursor?: string } = {},
    as = 'u-ama',
  ) => h.adapter.listHomeProjects('org-acme', as, { recent: [], ...query })

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    const s = h.schema
    await h.db.insert(s.user).values({
      id: 'u-eve',
      name: 'Eve',
      email: 'eve@acme.test',
      emailVerified: true,
      createdAt: T0,
      updatedAt: T0,
    })
    await h.db.insert(s.member).values({
      id: 'm-eve',
      userId: 'u-eve',
      organizationId: 'org-acme',
      role: 'member',
      createdAt: T0,
    })
    await h.db
      .insert(s.workspaceMembers)
      .values({ workspaceId: 'ws-sales', userId: 'u-eve', role: 'viewer', createdAt: T0 })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  async function addProjects(count: number) {
    const rows = Array.from({ length: count }, (_, i) => ({
      id: `p-x${String(i).padStart(2, '0')}`,
      organizationId: 'org-acme',
      slug: `x-${i}`,
      name: i === 3 ? 'Fifty %' : `X ${i}`,
      createdAt: new Date(Date.UTC(2027, 0, 1, 0, Math.floor(i / 2))).toISOString(),
      updatedAt: T0,
    }))
    // D1 binds at most 100 values a statement.
    for (const row of rows) await h.db.insert(h.schema.projects).values(row)
  }

  it('shows only the projects and workspaces the viewer opens', async () => {
    const { data } = await page({}, 'u-eve')
    expect(data).toMatchObject([
      { slug: 'project-101', current: false, workspaces: [{ id: 'ws-sales', name: 'Sales' }] },
    ])
    expect(data[0]!.people.count).toBeGreaterThan(0)
    expect(data[0]!.people.first.length).toBeLessThanOrEqual(3)
    expect((await page({}, 'u-stranger')).data).toEqual([])
  })

  it('leads with the first recent project still open, and pages without losing or repeating one', async () => {
    await addProjects(50)
    const recent = ['gone', 'project-101', 'x-40']
    const seen: string[] = []
    let cursor: string | undefined
    do {
      const result = await page({ recent, cursor })
      seen.push(...result.data.map((row) => row.slug))
      if (!cursor) expect(result.data[0]).toMatchObject({ slug: 'project-101', current: true })
      cursor = result.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toHaveLength(52)
    expect(new Set(seen).size).toBe(52)
  })

  it('does not repeat a current project that belongs on a later page', async () => {
    await addProjects(50)
    const first = await page({ recent: ['x-0'] })
    const rest = await page({ recent: ['x-0'], cursor: first.nextCursor! })
    expect(first.data[0]!.slug).toBe('x-0')
    expect(rest.data.map((row) => row.slug)).not.toContain('x-0')
  })

  it('searches project names and the names of workspaces the viewer opens', async () => {
    await addProjects(5)
    const slugs = async (search: string, as?: string) =>
      (await page({ search }, as)).data.map((row) => row.slug)
    expect(await slugs('pROJECT 101')).toEqual(['project-101'])
    expect(await slugs('sales')).toContain('project-101')
    expect(await slugs('ops', 'u-eve')).toEqual([])
    expect(await slugs('%')).toEqual(['x-3'])
  })

  it.each([
    ['Équipe Été', 'équipe'],
    ['Équipe Été', 'ÉTÉ'],
    ['équipe', 'ÉQUIPE'],
    ['ПРОДАЖИ Москва', 'продажи'],
    ['Straße', 'STRAß'],
    ['日本語 Ops', '日本'],
    ["O'Neil \\ 50_%", "o'neil \\ 50_%"],
    [
      'A name far longer than fifty bytes, as some people do write them',
      'LONGER than fifty bytes, as some people do write them',
    ],
    ['Абвгдежзийклмнопрстуфхцчшщъыьэюя', 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ'],
  ])('finds %s by %s, whatever the case', async (name, search) => {
    await h.db.insert(h.schema.projects).values({
      id: 'p-named',
      organizationId: 'org-acme',
      slug: 'named',
      name,
      createdAt: T0,
      updatedAt: T0,
    })
    expect((await page({ search })).data.map((row) => row.slug)).toEqual(['named'])
  })

  it('counts the projects the viewer opens for the tile', async () => {
    expect(await h.adapter.orgHomeSummary({ id: 'org-acme' }, 'u-ama')).toMatchObject({
      projects: 2,
    })
    expect(await h.adapter.orgHomeSummary({ id: 'org-acme' }, 'u-eve')).toMatchObject({
      projects: 1,
    })
  })

  it('answers the home summary by the organization’s slug, and only to its members', async () => {
    expect(await h.adapter.orgHomeSummary({ slug: 'acme' }, 'u-ama')).toEqual(
      await h.adapter.orgHomeSummary({ id: 'org-acme' }, 'u-ama'),
    )
    // Another organization's owner is not a member here; nor is there such an organization.
    expect(await h.adapter.orgHomeSummary({ slug: 'acme' }, 'u-cleo')).toBeNull()
    expect(await h.adapter.orgHomeSummary({ id: 'org-acme' }, 'u-cleo')).toBeNull()
    expect(await h.adapter.orgHomeSummary({ slug: 'nope' }, 'u-ama')).toBeNull()
  })
})
