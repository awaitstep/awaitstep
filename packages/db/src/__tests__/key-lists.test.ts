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
])('the access keys tables on %s', (_name, makeHarness) => {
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

  const list = (
    of: KeyListOf,
    query: { limit?: number; cursor?: string } = {},
    all = true,
    withSuffix = true,
    viewerId = 'u-ama',
  ) => h.adapter.listKeyRows(of, { ...query, now: AT, viewerId, everyPlace: all, withSuffix })
  const ids = async (of: KeyListOf) => (await list(of)).data.map((row) => row.id).sort()

  describe('creating a scoped key', () => {
    const scopedTo = async (id: string) => ({
      projects: await h.count('api_key_projects', `key_id = '${id}'`),
      workspaces: await h.count('api_key_workspaces', `key_id = '${id}'`),
      key: await h.count('api_keys', `id = '${id}'`),
    })
    const create = (id: string, scope: Record<string, unknown>, createdBy = 'u-ama') =>
      h.adapter.createApiKey({
        id,
        organizationId: 'org-acme',
        createdBy,
        name: id,
        keyHash: `hash-${id}`,
        keyPrefix: 'ask_test',
        scopes: '["read"]',
        permissions: '{"runs":["read"]}',
        ...scope,
      } as CreateApiKeyData)

    it('writes the key with one row per scope, a scope named twice counting once', async () => {
      const made = await create('twice', { level: 'project', projectIds: ['p-101', 'p-101'] })
      expect(made).toMatchObject({ id: 'twice', level: 'project', revokedAt: null })
      expect(await scopedTo('twice')).toEqual({ key: 1, projects: 1, workspaces: 0 })
      expect(await scopedTo('shared')).toEqual({ key: 1, projects: 0, workspaces: 2 })
    })

    it.each<[string, Record<string, unknown>, string?]>([
      ['a project of another organization', { level: 'project', projectIds: ['p-101', 'p-g'] }],
      ['another organization’s project first', { level: 'project', projectIds: ['p-g', 'p-101'] }],
      ['a project that does not exist', { level: 'project', projectIds: ['p-none'] }],
      ['no projects', { level: 'project', projectIds: [] }],
      [
        'a workspace of another project',
        { level: 'workspace', projectId: 'p-101', workspaceIds: ['ws-sales', 'ws-202'] },
      ],
      [
        'a project the workspaces are not in',
        { level: 'workspace', projectId: 'p-202', workspaceIds: ['ws-sales'] },
      ],
      [
        'a creator who is not in the organization',
        { level: 'project', projectIds: ['p-101'] },
        'u-cleo',
      ],
    ])('writes nothing at all for %s', async (_what, scope, createdBy) => {
      expect(await create('refused', scope, createdBy)).toBeNull()
      expect(await scopedTo('refused')).toEqual({ key: 0, projects: 0, workspaces: 0 })
    })

    it('checks the creator’s access and writes the key in one unit', async () => {
      if (!h.queries) return
      h.queries.length = 0
      await create('unit', { level: 'workspace', projectId: 'p-101', workspaceIds: ['ws-ops'] })
      expect(h.queries.map((query) => query.split(' ')[0])).toEqual(['insert', 'insert'])
    })
  })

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
      mine: true,
      source: 'key',
      reaches: { count: 1, first: ['Sales'] },
    })
  })

  it('marks a key as the viewer’s own only for the person it acts for', async () => {
    const of: KeyListOf = { list: 'workspace', workspaceId: 'ws-sales' }
    expect((await list(of)).data.map((key) => key.mine)).toEqual([true, true])
    const others = await list(of, {}, true, true, 'u-ben')
    expect(others.data.map((key) => key.mine)).toEqual([false, false])
  })

  it('reads a secret’s last characters only for someone who manages keys there', async () => {
    const of: KeyListOf = { list: 'workspace', workspaceId: 'ws-sales' }
    const row = (await list(of, {}, true, false)).data.find((key) => key.id === 'sales')!
    expect(row.keySuffix).toBeNull()
    expect(row.keyPrefix).toBe('ask_test')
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
