import { beforeEach, describe, expect, it } from 'vitest'
import { isPrepareError, prepareWorkflow } from '../lib/workflow-prepare.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// A workflow that places a marketplace node the organization hasn't
// installed, as an agent's conversion can: the source read names the node,
// so Code can send the person to install it instead of failing blind.

const PROJECT = 'projectId=p-101'

let h: SqliteApp

async function call(path: string, init: RequestInit = {}) {
  return h.app.request(`/api${path}`, h.as('u-ama', init))
}

const IR = {
  metadata: {
    name: 'test',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'step-1',
      type: 'step',
      name: 'Start',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'export default async function Start() {\n  return 1\n}\n' },
    },
    {
      id: 'slack',
      type: 'slack_send_not_installed',
      name: 'Send Slack',
      position: { x: 0, y: 100 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: {},
    },
  ],
  edges: [{ id: 'e1', source: 'step-1', target: 'slack' }],
  entryNodeId: 'step-1',
}

describe('source read with a node that isn’t installed', () => {
  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
  })

  it('names the node in a node finding', async () => {
    const saved = await call(`/workflows/wf-sales/versions?${PROJECT}`, h.json({ ir: IR }))
    expect([200, 201]).toContain(saved.status)

    const res = await call(`/workflows/wf-sales/source?${PROJECT}`)
    const body = (await res.json()) as {
      error?: string
      diagnostics?: { source: string; nodeId?: string; message: string }[]
    }
    expect(res.status).toBe(422)
    expect(body.diagnostics).toContainEqual(
      expect.objectContaining({ source: 'node', nodeId: 'slack' }),
    )
    expect(body.error).toContain('“Send Slack”')
  })

  it('reports the node beside the check’s other findings, and says it checked nodes', async () => {
    const saved = await call(`/workflows/wf-sales/versions?${PROJECT}`, h.json({ ir: IR }))
    expect([200, 201]).toContain(saved.status)

    const res = await call(`/workflows/wf-sales/source/check?${PROJECT}`, h.json({}))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ok: boolean
      checked: string[]
      diagnostics: { source: string; nodeId?: string }[]
    }
    expect(body.ok).toBe(false)
    expect(body.checked).toContain('node')
    expect(
      body.diagnostics.filter((d) => d.source === 'node' && d.nodeId === 'slack'),
    ).toHaveLength(1)
  })

  it('refuses a deploy naming every node that isn’t installed', async () => {
    const twoMissing = {
      ...IR,
      nodes: [
        ...IR.nodes,
        { ...IR.nodes[1]!, id: 'sheets', type: 'sheets_not_installed', name: 'Append Row' },
      ],
      edges: [...IR.edges, { id: 'e2', source: 'slack', target: 'sheets' }],
    }
    const saved = await call(`/workflows/wf-sales/versions?${PROJECT}`, h.json({ ir: twoMissing }))
    expect([200, 201]).toContain(saved.status)

    const workflow = await h.adapter.getWorkflowById('wf-sales')
    const result = await prepareWorkflow({
      db: h.adapter,
      workflow: workflow!,
      organizationId: 'org-acme',
      projectId: 'p-101',
    })
    expect(isPrepareError(result)).toBe(true)
    if (!isPrepareError(result)) return
    expect(result.status).toBe(422)
    expect(result.error).toBe('2 nodes aren’t installed in this organization')
    expect(JSON.stringify(result.details)).toContain('“Send Slack”')
    expect(JSON.stringify(result.details)).toContain('“Append Row”')
  })
})
