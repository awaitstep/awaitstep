import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreateApiKeyData } from '../types.js'
import type { KeyListOf } from '../key-list-types.js'
import {
  type Harness,
  d1Harness,
  NOW,
  OLD,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const AT = NOW.toISOString()
const LATER = '2026-12-01T00:00:00.000Z'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('the API keys tables on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  async function key(
    id: string,
    scope: { projectIds?: string[]; workspaceIds?: string[] },
    expiresAt: string | null = null,
  ) {
    await h.adapter.createApiKey({
      id,
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      name: id,
      keyHash: `hash-${id}`,
      keyPrefix: 'ask_test',
      keySuffix: 'a71d',
      scopes: '["read"]',
      permissions: '{"runs":["read"]}',
      expiresAt,
      ...(scope.projectIds
        ? { level: 'project', projectIds: scope.projectIds }
        : scope.workspaceIds
          ? { level: 'workspace', projectId: 'p-101', workspaceIds: scope.workspaceIds }
          : { level: 'organization' }),
    } as CreateApiKeyData)
  }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await key('org', {})
    await key('bundle', { projectIds: ['p-202', 'p-101'] })
    await key('bundle-old', { projectIds: ['p-202', 'p-101'] }, OLD)
    await key('project', { projectIds: ['p-101'] })
    await key('shared', { workspaceIds: ['ws-sales', 'ws-ops'] })
    await key('sales', { workspaceIds: ['ws-sales'] }, LATER)
    await key('sales-old', { workspaceIds: ['ws-sales'] }, OLD)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const list = (of: KeyListOf, query: { limit?: number; cursor?: string } = {}, all = true) =>
    h.adapter.listKeyRows(of, { ...query, now: AT, everyPlace: all })
  const ids = async (of: KeyListOf) => (await list(of)).data.map((row) => row.id).sort()

  it.each<[KeyListOf, string[]]>([
    [{ list: 'organization', organizationId: 'org-acme' }, ['bundle', 'bundle-old', 'org']],
    [{ list: 'organization', organizationId: 'org-globex' }, []],
    [{ list: 'project', projectId: 'p-101' }, ['project', 'shared']],
    [{ list: 'project', projectId: 'p-202' }, []],
    [{ list: 'reaching-project', projectId: 'p-101' }, ['bundle']],
    [{ list: 'workspace', workspaceId: 'ws-sales' }, ['sales', 'sales-old']],
    [{ list: 'workspace', workspaceId: 'ws-ops' }, []],
    [{ list: 'shared-with-workspace', workspaceId: 'ws-ops' }, ['shared']],
    [{ list: 'workspace-project', workspaceId: 'ws-ops' }, ['bundle', 'project']],
    [{ list: 'workspace-project', workspaceId: 'ws-202' }, ['bundle']],
  ])('lists %j', async (of, expected) => {
    expect(await ids(of)).toEqual(expected)
    expect((await list(of)).counts?.total ?? 0).toBe(expected.length)
  })

  it('answers what a row draws', async () => {
    const { data, counts } = await list({ list: 'workspace', workspaceId: 'ws-sales' })
    expect(counts).toEqual({ total: 2, active: 1 })
    expect(data.find((row) => row.id === 'sales')).toEqual({
      id: 'sales',
      level: 'workspace',
      name: 'sales',
      keyPrefix: 'ask_test',
      keySuffix: 'a71d',
      permissions: '{"runs":["read"]}',
      expiresAt: LATER,
      lastUsedAt: null,
      createdByName: 'Ama Mensah',
      reaches: { count: 1, first: ['Sales'] },
    })
  })

  it('names the first two live places a key reaches and counts the rest', async () => {
    await h.db.insert(h.schema.workspaces).values({
      id: 'ws-a',
      projectId: 'p-101',
      name: 'Accounts',
      slug: 'accounts',
      createdAt: OLD,
      updatedAt: OLD,
    })
    await key('three', { workspaceIds: ['ws-sales', 'ws-ops', 'ws-a'] })
    const of: KeyListOf = { list: 'shared-with-workspace', workspaceId: 'ws-sales' }
    const reaches = async (everyPlace: boolean) =>
      (await list(of, {}, everyPlace)).data.find((row) => row.id === 'three')!.reaches
    expect(await reaches(true)).toEqual({ count: 3, first: ['Accounts', 'Ops'] })
    // Anyone but an organization admin reads only the place the list is for.
    expect(await reaches(false)).toEqual({ count: 1, first: ['Sales'] })
    const project = await list({ list: 'reaching-project', projectId: 'p-101' }, {}, false)
    expect(project.data[0]!.reaches).toEqual({ count: 1, first: ['Project 101'] })
  })

  it('pages newest first, counting once', async () => {
    const of: KeyListOf = { list: 'organization', organizationId: 'org-acme' }
    const first = await list(of, { limit: 2 })
    expect(first.data).toHaveLength(2)
    expect(first.counts).toEqual({ total: 3, active: 2 })
    const rest = await list(of, { limit: 2, cursor: first.nextCursor! })
    expect(rest.counts).toBeNull()
    expect(rest.nextCursor).toBeNull()
    expect(new Set([...first.data, ...rest.data].map((row) => row.id)).size).toBe(3)
  })
})
