import { describe, it, expect, beforeEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { presetPermissions } from '@awaitstep/ir'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// Who calls whom, through the real API on a real database: a save records
// it, Delete and Unshare answer `brokenCallers`, and neither is blocked by it.
// A caller is named only to someone (or a key) that can open its workspace.
// Ama owns Acme; Sales holds wf-sales and the Order Flow it calls, Ops holds
// wf-ops, which calls wf-sales once that is shared.

const T0 = '2026-10-20T00:00:00.000Z'

describe('call warnings', () => {
  let h: SqliteApp
  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
    await h.seed.workflow('wf-order', 'p-101', 'ws-sales', 'Order Flow')
  })

  const callIr = (target: string, kind = 'awaitstep') => ({
    metadata: { name: 'In sales', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    nodes: [
      {
        id: 'call-1',
        type: 'sub_workflow',
        name: 'Call it',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          target: kind,
          workflowId: target,
          params: { cf: { scriptName: 'billing', workflowName: 'charge', className: 'Charge' } },
        },
      },
    ],
    edges: [],
    entryNodeId: 'call-1',
  })

  // Ama owns Acme, so every caller is hers to see named.
  const callers = (id: string) => h.adapter.getWorkflowCallers(id, { userId: 'u-ama' })

  const save = (body: unknown) =>
    h.app.request('/api/workflows/wf-sales/versions?projectId=p-101', h.as('u-ama', h.json(body)))
  const read = async (who: string, path: string) => {
    const res = await h.app.request(`/api${path}`, h.as(who))
    return { status: res.status, body: await res.json() }
  }

  async function share(shared: boolean) {
    return h.app.request(
      '/api/workflows/wf-sales/share?projectId=p-101',
      h.as('u-ama', h.json({ shared }, 'PUT')),
    )
  }

  /** Ops's wf-ops calls Sales's wf-sales, as a save of wf-ops would record it. */
  async function opsCallsSales() {
    await h.db
      .update(h.schema.workflows)
      .set({ sharedAt: '2026-10-20T00:00:00.000Z', sharedBy: 'u-ama' })
      .where(eq(h.schema.workflows.id, 'wf-sales'))
    await h.db.insert(h.schema.workflowCalls).values({
      callerWorkflowId: 'wf-ops',
      targetWorkflowId: 'wf-sales',
    })
  }

  // Typed on the Cloudflare side, a name AwaitStep deployed would be bound past the reach check: Order
  // Flow's Worker or workflow name (on Cloudflare the same), or another project's, never reaches a deploy
  // that way.
  it.each([
    [
      'its Worker',
      { scriptName: 'awaitstep-wf-order', workflowName: 'charge' },
      'awaitstep-wf-order',
      'which AwaitStep deploys',
    ],
    [
      'its workflow name',
      { scriptName: 'billing', workflowName: 'AwaitStep-WF-Order' },
      'AwaitStep-WF-Order',
      'which AwaitStep deploys',
    ],
    [
      'another project’s workflow name',
      { scriptName: 'billing', workflowName: 'awaitstep-wf-far' },
      'awaitstep-wf-far',
      'which it cannot reach',
    ],
  ])('warns when the Cloudflare side types %s', async (_, names, named, said) => {
    await h.seed.workflow('wf-far', 'p-202', 'ws-202', 'Far Flow')
    await h.db.insert(h.schema.deployments).values([
      { id: 'd-order', workflowId: 'wf-order', serviceName: 'awaitstep-wf-order', deployedName: 'awaitstep-wf-order', status: 'success', createdAt: T0 }, // prettier-ignore
      { id: 'd-far', workflowId: 'wf-far', serviceName: 'awaitstep-wf-far', deployedName: 'awaitstep-wf-far', status: 'success', createdAt: T0 }, // prettier-ignore
    ])
    const ir = callIr('', 'cloudflare')
    ir.nodes[0]!.data.params = { cf: { ...names, className: 'Charge' } }
    const res = await save({ ir })
    expect(res.status).toBe(201)
    const { warnings } = await res.json()
    expect(warnings).toEqual([
      expect.objectContaining({
        nodeId: 'call-1',
        message: expect.stringContaining(`"${named}", ${said}`),
      }),
    ])
  })

  it('records what a save picks on AwaitStep, replacing what the last save picked', async () => {
    expect((await save({ ir: callIr('wf-order') })).status).toBe(201)
    expect(await callers('wf-order')).toEqual({
      count: 1,
      first: ['In sales'],
    })

    // The next save picks nothing the API records: the old call is gone.
    expect((await save({ ir: callIr('wf-order', 'cloudflare') })).status).toBe(200)
    expect(await callers('wf-order')).toEqual({ count: 0, first: [] })
  })

  it('lists what a call node may pick: its own workspace first, then what others share', async () => {
    await share(true)
    const ops = await read(
      'u-ama',
      '/workflows/wf-ops/page/call-options?projectId=p-101&kind=workflow',
    )
    expect(ops).toEqual({
      status: 200,
      body: [
        {
          id: 'wf-sales',
          name: 'In sales',
          sharedFrom: 'Sales',
          workspaceSlug: 'sales',
          liveOn: [],
        },
      ],
    })
    const sales = await read(
      'u-ama',
      '/workflows/wf-sales/page/call-options?projectId=p-101&kind=workflow',
    )
    // Order Flow is in Sales; Ops's workflow is not shared, and the caller is never listed.
    expect(sales.body.map((option: { id: string }) => option.id)).toEqual(['wf-order'])
    const picked = await read(
      'u-ama',
      '/workflows/wf-ops/page/call-picked?projectId=p-101&kind=workflow&id=wf-sales',
    )
    // Only what the closed picker shows.
    expect(Object.keys(picked.body).sort()).toEqual(['id', 'liveOn', 'name', 'workspaceSlug'])
    expect(picked.body).toMatchObject({ id: 'wf-sales', name: 'In sales', workspaceSlug: 'sales' })
    // Out of reach once unshared: nothing to show.
    await share(false)
    const gone = await read(
      'u-ama',
      '/workflows/wf-ops/page/call-picked?projectId=p-101&kind=workflow&id=wf-sales',
    )
    expect(gone).toEqual({ status: 200, body: null })
    const wrong = await read(
      'u-ama',
      '/workflows/wf-sales/page/call-options?projectId=p-101&kind=both',
    )
    expect(wrong.status).toBe(422)
  })

  it('leaves the recorded calls alone when a save is refused', async () => {
    expect((await save({ ir: callIr('wf-order') })).status).toBe(201)
    const refused = await save({ ir: callIr('wf-ops'), baseGraphHash: 'deadbeefdeadbeef' })
    expect(refused.status).toBe(409)
    expect((await callers('wf-order')).count).toBe(1)
  })

  it('rewrites the calls when a version is reverted to', async () => {
    const first = await (await save({ ir: callIr('wf-order') })).json()
    // A version that has been deployed is kept: the next save is a new one.
    await h.db.insert(h.schema.deployments).values({
      id: 'd-first',
      workflowId: 'wf-sales',
      versionId: first.id,
      versionNumber: 1,
      serviceName: 'awaitstep-wf-sales',
      status: 'success',
      createdAt: T0,
    })
    expect((await save({ ir: callIr('wf-order', 'cloudflare') })).status).toBe(201)
    expect((await callers('wf-order')).count).toBe(0)

    const reverted = await h.app.request(
      `/api/workflows/wf-sales/versions/${first.id}/revert?projectId=p-101`,
      h.as('u-ama', { method: 'POST' }),
    )
    expect(reverted.status).toBe(201)
    expect(await callers('wf-order')).toEqual({
      count: 1,
      first: ['In sales'],
    })
  })

  it('says who calls it to Delete, and still deletes it', async () => {
    await opsCallsSales()
    const removal = await read('u-ama', '/workflows/wf-sales/page/removal?projectId=p-101')
    expect(removal.body.calledBy).toEqual({ count: 1, first: ['In ops'] })

    const deleted = await h.app.request(
      '/api/workflows/wf-sales?projectId=p-101',
      h.as('u-ama', { method: 'DELETE' }),
    )
    expect(deleted.status).toBe(200)
    expect(await deleted.json()).toEqual({
      ok: true,
      brokenCallers: { count: 1, first: ['In ops'] },
    })
  })

  it('answers an unshare with who in other workspaces it breaks, and still unshares', async () => {
    await opsCallsSales()
    const impact = await read('u-ama', '/workflows/wf-sales/page/unshare-impact?projectId=p-101')
    expect(impact).toEqual({
      status: 200,
      body: { count: 1, first: ['In ops'] },
    })

    const off = await share(false)
    expect(off.status).toBe(200)
    expect(await off.json()).toEqual({
      sharing: null,
      brokenCallers: { count: 1, first: ['In ops'] },
    })
    expect((await h.adapter.getWorkflowById('wf-sales'))!.sharedAt).toBeNull()
  })

  it('does not count its own workspace’s callers as broken by an unshare', async () => {
    await share(true)
    await h.db.insert(h.schema.workflowCalls).values({
      callerWorkflowId: 'wf-order',
      targetWorkflowId: 'wf-sales',
    })
    const impact = await read('u-ama', '/workflows/wf-sales/page/unshare-impact?projectId=p-101')
    expect(impact.body).toEqual({ count: 0, first: [] })
    expect(await (await share(false)).json()).toEqual({ sharing: null })
  })

  it('counts callers the reader cannot open, without naming them', async () => {
    await opsCallsSales()
    // Eve views Sales only: Ops's workflow is counted, never named.
    const removal = await read('u-eve', '/workflows/wf-sales/page/removal?projectId=p-101')
    expect(removal.body.calledBy).toEqual({ count: 1, first: [] })
    // Unshare's question is for those who may unshare: a viewer is refused it,
    // and an editor of Sales alone gets the count without the name.
    const refused = await read('u-eve', '/workflows/wf-sales/page/unshare-impact?projectId=p-101')
    expect(refused.status).toBe(403)
    await h.seed.workspaceGrant('ws-sales', 'u-fay', 'editor')
    const impact = await read('u-fay', '/workflows/wf-sales/page/unshare-impact?projectId=p-101')
    expect(impact).toEqual({ status: 200, body: { count: 1, first: [] } })

    // A key held to Sales reads as its creator, but only within its workspace.
    const asSales = await h.seed.key(
      'k-sales',
      'u-ama',
      { level: 'workspace', projectId: 'p-101', workspaceId: 'ws-sales' },
      presetPermissions('workspace', 'full'),
    )
    const off = await h.app.request('/api/workflows/wf-sales/share', {
      method: 'PUT',
      headers: asSales.headers,
      body: JSON.stringify({ shared: false }),
    })
    expect(off.status).toBe(200)
    expect(await off.json()).toEqual({ sharing: null, brokenCallers: { count: 1, first: [] } })
  })

  it('leaves brokenCallers off when nothing calls it', async () => {
    const deleted = await h.app.request(
      '/api/workflows/wf-order?projectId=p-101',
      h.as('u-ama', { method: 'DELETE' }),
    )
    expect(await deleted.json()).toEqual({ ok: true })
    expect(await (await share(true)).json()).toEqual({
      sharing: { sharedAt: expect.any(String), sharedBy: { id: 'u-ama', name: 'Ama Mensah' } },
    })
  })
})
