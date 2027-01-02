import { describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// An older workflow's names in code, switched to lowercase, on a real
// database. Ama owns Acme; wf-sales is in Project 101's Sales workspace, where
// Eve may only look.

const BASE = '/api/workflows/wf-sales'
const PLACE = '?projectId=p-101'

const step = (id: string, name: string, code: string) => ({
  id,
  type: 'step',
  name,
  position: { x: 0, y: 0 },
  version: '1.0.0',
  data: { code },
})

/** "Sunny" and a step that reads it by its older name; `nameStyle` as given. */
const document = (nameStyle?: 'typed' | 'lowercase') => ({
  metadata: { name: 'In sales', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
  ...(nameStyle && { nameStyle }),
  nodes: [
    step(
      'a',
      'Sunny',
      `export default async function ${nameStyle === 'lowercase' ? 'sunny' : 'Sunny'}() {\n  return { id: 1 }\n}`,
    ),
    step(
      'b',
      'reader',
      `export default async function reader({ inputs }) {\n  return inputs.${nameStyle === 'lowercase' ? 'sunny' : 'Sunny'}.id\n}`,
    ),
  ],
  edges: [{ id: 'e', source: 'a', target: 'b' }],
  entryNodeId: 'a',
})

async function setUp(nameStyle: 'typed' | 'lowercase' = 'typed') {
  const h = createSqliteApp()
  await seedAcme(h)
  const res = await h.app.request(
    `${BASE}/versions${PLACE}`,
    h.as('u-ama', h.json({ ir: document(nameStyle) })),
  )
  expect(res.status).toBe(201)
  return { h, saved: (await res.json()) as { id: string; graphHash: string } }
}

const get = (h: SqliteApp, path: string, user = 'u-ama') =>
  h.app.request(`${BASE}/page/name-switch${path}${PLACE}`, h.as(user))
const post = (h: SqliteApp, path: string, body: unknown = {}, user = 'u-ama') =>
  h.app.request(`${BASE}/page/name-switch${path}${PLACE}`, h.as(user, h.json(body)))
const latest = async (h: SqliteApp) => {
  const res = await h.app.request(`${BASE}/full${PLACE}`, h.as('u-ama'))
  const body = (await res.json()) as { version: { version: number; ir: string } }
  return { version: body.version.version, ir: JSON.parse(body.version.ir) }
}

describe('switching an older workflow to lowercase names in code', () => {
  it('offers it with one name that would change, and lists every change', async () => {
    const { h, saved } = await setUp()
    expect(await (await get(h, '')).json()).toEqual({
      example: { from: 'Sunny', to: 'sunny' },
      kept: false,
    })
    expect(await (await get(h, '/changes')).json()).toEqual({
      renamed: [{ nodeId: 'a', name: 'Sunny', from: 'Sunny', to: 'sunny' }],
      fixFirst: [],
      review: [],
      savesAs: 2,
      graphHash: saved.graphHash,
    })
  })

  it('makes no offer for a workflow that has lowercase names', async () => {
    const { h } = await setUp('lowercase')
    expect(await (await get(h, '')).json()).toEqual({ example: null, kept: false })
    expect((await get(h, '/changes')).status).toBe(409)
    expect((await post(h, '', { graphHash: 'x' })).status).toBe(409)
  })

  it('saves the switch as a version of its own, also over one that never went out, with every read renamed', async () => {
    const { h, saved } = await setUp()
    const res = await post(h, '', { graphHash: saved.graphHash })
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ version: 2, review: [] })
    const { ir } = await latest(h)
    expect(ir.nameStyle).toBe('lowercase')
    expect(ir.nodes[0].data.code).toContain('function sunny()')
    expect(ir.nodes[1].data.code).toContain('inputs.sunny.id')
    expect(await (await get(h, '')).json()).toMatchObject({ example: null })
  })

  it('keeps the version before with its older names, to go back to', async () => {
    const { h, saved } = await setUp()
    await h.db.insert(h.schema.deployments).values({
      id: 'd1',
      workflowId: 'wf-sales',
      versionId: saved.id,
      serviceName: 'svc',
      status: 'success',
      createdAt: '2026-10-21T00:00:00.000Z',
    })
    expect(await (await get(h, '/changes')).json()).toMatchObject({ savesAs: 2 })
    const res = await post(h, '', { graphHash: saved.graphHash })
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ version: 2 })

    // Going back to the version before brings its older names back.
    const back = await h.app.request(
      `${BASE}/versions/${saved.id}/revert${PLACE}`,
      h.as('u-ama', { method: 'POST' }),
    )
    expect(back.status).toBe(201)
    const { ir } = await latest(h)
    expect(ir.nameStyle).not.toBe('lowercase')
    expect(ir.nodes[1].data.code).toContain('inputs.Sunny.id')
    expect(await (await get(h, '')).json()).toMatchObject({
      example: { from: 'Sunny', to: 'sunny' },
    })
  })

  it('keeps the project files of a version whose files are not in the table', async () => {
    const h = createSqliteApp()
    await seedAcme(h)
    const carrying = {
      ...document('typed'),
      runtime: { files: [{ path: 'lib/rates.ts', source: 'export const rate = 2' }] },
    }
    const first = await h.app.request(
      `${BASE}/versions${PLACE}`,
      h.as('u-ama', h.json({ ir: carrying })),
    )
    const saved = (await first.json()) as { graphHash: string }
    await h.db.delete(h.schema.workflowFiles)
    const res = await post(h, '', { graphHash: saved.graphHash })
    expect(res.status).toBe(201)
    const { ir } = await latest(h)
    expect(ir.runtime.files.map((one: { path: string }) => one.path)).toContain('lib/rates.ts')
  })

  it('names the loop item to rename first when the new name of a step would clash with it', async () => {
    const h = createSqliteApp()
    await seedAcme(h)
    const ir = {
      ...document('typed'),
      nodes: [
        step('a', 'Order', 'export default async function Order() {\n  return { items: [1] }\n}'),
        {
          ...step('b', 'Each order', ''),
          type: 'loop',
          data: { loopType: 'forEach', collection: '{{Order.items}}', itemVar: 'order' },
        },
        step('c', 'work', 'export default async function work() {\n  return 1\n}'),
      ],
      edges: [
        { id: 'e', source: 'a', target: 'b' },
        { id: 'f', source: 'b', target: 'c', label: 'body' },
      ],
    }
    const first = await h.app.request(`${BASE}/versions${PLACE}`, h.as('u-ama', h.json({ ir })))
    expect(first.status).toBe(201)
    const saved = (await first.json()) as { graphHash: string }
    const changes = (await (await get(h, '/changes')).json()) as Record<string, unknown>
    expect(changes).toMatchObject({
      fixFirst: [{ nodeId: 'b', name: 'Each order', message: expect.stringContaining('`order`') }],
      review: [],
    })
    expect((await post(h, '', { graphHash: saved.graphHash })).status).toBe(400)
    expect((await latest(h)).ir.nameStyle).not.toBe('lowercase')
  })

  it('writes nothing when the workflow changed since the list was made', async () => {
    const { h, saved } = await setUp()
    const changed = document('typed')
    changed.nodes[1]!.data.code = changed.nodes[1]!.data.code.replace('.id', '.id + 1')
    const again = await h.app.request(
      `${BASE}/versions${PLACE}`,
      h.as('u-ama', h.json({ ir: changed, baseGraphHash: saved.graphHash })),
    )
    expect(again.status).toBe(200)
    const res = await post(h, '', { graphHash: saved.graphHash })
    expect(res.status).toBe(409)
    expect((await latest(h)).ir.nameStyle).not.toBe('lowercase')
  })

  it('names a project file that still holds an older name', async () => {
    const { h } = await setUp()
    const put = await h.app.request(
      `${BASE}/files/lib/read.ts${PLACE}`,
      h.as('u-ama', {
        method: 'PUT',
        body: JSON.stringify({ source: 'export const read = (all: any) => all.Sunny\n' }),
        headers: { 'If-None-Match': '*' },
      }),
    )
    expect(put.status).toBeLessThan(300)
    const changes = (await (await get(h, '/changes')).json()) as { review: unknown[] }
    expect(changes.review).toEqual([
      { nodeId: null, name: 'lib/read.ts', message: expect.stringContaining('`Sunny`') },
    ])
  })

  it('remembers that the older names are kept, for everyone in the workflow', async () => {
    const { h } = await setUp()
    expect((await post(h, '/keep')).status).toBe(204)
    expect(await (await get(h, '')).json()).toMatchObject({ kept: true })
    // Keeping them made no version.
    expect((await latest(h)).version).toBe(1)
  })

  it('is closed to someone who may only look', async () => {
    const { h, saved } = await setUp()
    expect((await get(h, '', 'u-eve')).status).toBe(403)
    expect((await get(h, '/changes', 'u-eve')).status).toBe(403)
    expect((await post(h, '/keep', {}, 'u-eve')).status).toBe(403)
    expect((await post(h, '', { graphHash: saved.graphHash }, 'u-eve')).status).toBe(403)
    expect((await latest(h)).ir.nameStyle).not.toBe('lowercase')
  })
})
