import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { MAX_GRAPH_NODES } from '@awaitstep/ir'
import { nodeLimitFromEnv } from '../lib/node-limit.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// The node limit and the size ceilings at save, on a real database. Ama owns
// Acme; wf-sales is in Project 101's Sales workspace.

/** `count` steps in a row; `tag` changes the code, so the save is not a no-op. */
function chain(count: number, tag = 'a') {
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: `s${i}`,
    type: 'step',
    name: `Step ${i}`,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    data: { code: `return '${tag}';` },
  }))
  return {
    metadata: { name: 'In sales', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: `s${i}`, target: n.id })),
    entryNodeId: 's0',
  }
}

/** `levels` if/else branches, each inside the one before, with a step in the innermost. */
function nested(levels: number) {
  const ir = chain(1)
  const branches = Array.from({ length: levels }, (_, i) => ({
    id: `b${i}`,
    type: 'branch',
    name: `Branch ${i}`,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    data: {
      branches: [
        { label: 'yes', condition: 'true' },
        { label: 'no', condition: '' },
      ],
    },
  }))
  const children = [...branches.slice(1).map((b) => b.id), 's0']
  return {
    ...ir,
    nodes: [...branches, ...ir.nodes],
    edges: children.map((target, i) => ({ id: `e${i}`, source: `b${i}`, target, label: 'yes' })),
    entryNodeId: 'b0',
  }
}

/** `count` if/else branches in a row, both paths of each rejoining at the next. */
function rejoining(count: number) {
  const step = (id: string) => ({ ...chain(1).nodes[0]!, id, name: id })
  const nodes: unknown[] = []
  const edges: unknown[] = []
  for (let i = 0; i < count; i++) {
    const [branch] = nested(1).nodes
    nodes.push({ ...branch, id: `b${i}`, name: `Branch ${i}` }, step(`y${i}`), step(`n${i}`))
    const next = i + 1 < count ? `b${i + 1}` : 'end'
    edges.push(
      { id: `ey${i}`, source: `b${i}`, target: `y${i}`, label: 'yes' },
      { id: `en${i}`, source: `b${i}`, target: `n${i}`, label: 'no' },
      { id: `jy${i}`, source: `y${i}`, target: next },
      { id: `jn${i}`, source: `n${i}`, target: next },
    )
  }
  nodes.push(step('end'))
  return { ...chain(1), nodes, edges, entryNodeId: 'b0' }
}

/** A short chain with copies of its first connection, to `count` connections. */
function connections(count: number) {
  const ir = chain(3)
  const extra = Array.from({ length: count - 2 }, (_, i) => ({
    id: `x${i}`,
    source: 's0',
    target: 's1',
  }))
  return { ...ir, edges: [...ir.edges, ...extra] }
}

async function setUp(options: Parameters<typeof createSqliteApp>[0] = {}) {
  const h = createSqliteApp(options)
  await seedAcme(h)
  return h
}

const save = (h: SqliteApp, ir: unknown) =>
  h.app.request('/api/workflows/wf-sales/versions?projectId=p-101', h.as('u-ama', h.json({ ir })))

/** Marks a version deployed, so the next save writes a new version rather than overwriting it. */
async function deployed(h: SqliteApp, versionId: string, id: string) {
  await h.db.insert(h.schema.deployments).values({
    id,
    workflowId: 'wf-sales',
    versionId,
    serviceName: 'svc',
    status: 'success',
    createdAt: '2026-10-21T00:00:00.000Z',
  })
}

describe('node limit at save', () => {
  it('saves 100 nodes and refuses 101 when the install sets no limit', async () => {
    const h = await setUp()
    expect((await save(h, chain(100))).status).toBe(201)
    const res = await save(h, chain(101, 'b'))
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      error: 'Too many nodes',
      details: [
        {
          path: 'nodes',
          message:
            'This workflow has 101 nodes, and the limit is 100. Remove 1 node, or move part of it into a sub-workflow.',
        },
      ],
    })
  })

  it('takes the limit the install is configured with', async () => {
    const h = await setUp({ nodeLimit: 150 })
    expect((await save(h, chain(150))).status).toBe(201)
    expect((await save(h, chain(151, 'b'))).status).toBe(422)
  })

  it.each([
    ['no number', Number.NaN],
    ['zero', 0],
    ['a fraction', 12.5],
  ])("falls back to the install's limit when an extension answers %s", async (_, answer) => {
    const h = await setUp({
      withDatabase: () => [{ id: 'plans', settings: { nodeLimit: async () => answer } }],
    })
    expect((await save(h, chain(100))).status).toBe(201)
    expect((await save(h, chain(101, 'b'))).status).toBe(422)
  })

  it.each([
    ['text', '150', 150],
    ['a number, as a Worker var holds it', 150, 150],
    ['blank', '  ', undefined],
    ['unset', undefined, undefined],
  ])('reads WORKFLOW_NODE_LIMIT given as %s', (_, value, limit) => {
    expect(nodeLimitFromEnv({ WORKFLOW_NODE_LIMIT: value })).toBe(limit)
  })

  it('refuses to start with a limit outside the bounds', () => {
    expect(() => createSqliteApp({ nodeLimit: 301 })).toThrow('from 50 to 300')
    expect(() => createSqliteApp({ nodeLimit: 49 })).toThrow('from 50 to 300')
  })

  it("follows an extension's limit per organization, and keeps saving a workflow over a lowered one while it adds no nodes", async () => {
    let limit = 200
    const asked: string[] = []
    const h = await setUp({
      withDatabase: () => [
        {
          id: 'plans',
          settings: {
            async nodeLimit(organizationId) {
              asked.push(organizationId)
              return limit
            },
          },
        },
      ],
    })
    const first = await save(h, chain(150))
    expect(first.status).toBe(201)
    expect(asked).toEqual(['org-acme'])

    limit = 100
    // Same size, changed code: saves.
    expect((await save(h, chain(150, 'b'))).status).toBe(200)
    // Fewer nodes, still over: saves.
    expect((await save(h, chain(140, 'c'))).status).toBe(200)
    // One more than the latest: refused, and nothing is written.
    const grown = await save(h, chain(141, 'd'))
    expect(grown.status).toBe(422)
    expect((await grown.json()).details[0].message).toBe(
      'This workflow has 141 nodes, and the limit is 100. It was over the limit already, so a save may not add nodes: remove 1 node.',
    )
    const rows = await h.db
      .select({ ir: h.schema.workflowVersions.ir })
      .from(h.schema.workflowVersions)
    expect(JSON.parse(rows[0]!.ir).nodes).toHaveLength(140)
  })

  it('judges a revert as a save: no going back to a version with more nodes than a lowered limit and the latest', async () => {
    let limit = 200
    const h = await setUp({
      withDatabase: () => [{ id: 'plans', settings: { nodeLimit: async () => limit } }],
    })
    const big = await (await save(h, chain(150))).json()
    await deployed(h, big.id, 'd-1')
    const small = await save(h, chain(80, 'b'))
    expect(small.status).toBe(201)

    limit = 100
    const refused = await h.app.request(
      `/api/workflows/wf-sales/versions/${big.id}/revert?projectId=p-101`,
      h.as('u-ama', { method: 'POST' }),
    )
    expect(refused.status).toBe(422)
    expect((await refused.json()).details[0].message).toContain('the limit is 100')
    expect(await h.db.select().from(h.schema.workflowVersions)).toHaveLength(2)

    limit = 200
    const reverted = await h.app.request(
      `/api/workflows/wf-sales/versions/${big.id}/revert?projectId=p-101`,
      h.as('u-ama', { method: 'POST' }),
    )
    expect(reverted.status).toBe(201)
  })
})

describe('size ceilings at revert', () => {
  it('refuses to bring back a version nested past the ceiling, and writes nothing', async () => {
    const h = await setUp()
    const old = await (await save(h, chain(3))).json()
    // Stored before the ceiling: written to the row directly, as no save would take it now.
    await h.db
      .update(h.schema.workflowVersions)
      .set({ ir: JSON.stringify(nested(51)) })
      .where(eq(h.schema.workflowVersions.id, old.id))
    await deployed(h, old.id, 'd-1')
    expect((await save(h, chain(4, 'b'))).status).toBe(201)

    const res = await h.app.request(
      `/api/workflows/wf-sales/versions/${old.id}/revert?projectId=p-101`,
      h.as('u-ama', { method: 'POST' }),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).details[0].message).toContain('sits inside 50 other containers')
    expect(await h.db.select().from(h.schema.workflowVersions)).toHaveLength(2)
  })
})

describe('size ceilings at save', () => {
  it.each([
    [
      'more nodes than the ceiling',
      chain(MAX_GRAPH_NODES + 1),
      `A workflow can have at most ${MAX_GRAPH_NODES} nodes`,
    ],
    ['more connections than the ceiling', connections(1001), 'at most 1,000 connections'],
    ['containers nested past the ceiling', nested(51), 'sits inside 50 other containers'],
    // Once 270 MB of code and three minutes of a busy server.
    ['18 branches rejoining in a row', rejoining(18), 'extra copies (at most 2000)'],
  ])('refuses %s, naming the ceiling, whatever the node limit', async (_, ir, message) => {
    const h = await setUp({
      withDatabase: () => [{ id: 'plans', settings: { nodeLimit: async () => 1000 } }],
    })
    const res = await save(h, ir)
    expect(res.status).toBe(400)
    expect((await res.json()).details[0].message).toContain(message)
  })

  it('saves containers nested to the ceiling', async () => {
    const h = await setUp()
    expect((await save(h, nested(50))).status).toBe(201)
  })
})
