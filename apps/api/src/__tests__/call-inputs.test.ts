import { describe, it, expect, beforeEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// A call node's inputs, through the real API on a real database: the form's
// read of what the picked workflow takes, and a save's warnings about what a
// call set as a form leaves out or gets wrong. Sales holds wf-sales (the
// caller) and Order Flow, whose current version takes an email and seats.

const T0 = '2026-10-20T00:00:00.000Z'

const EMAIL = { name: 'email', type: 'string', format: 'email' }
const SEATS = { name: 'seats', type: 'integer', min: 1 }
const NOTE = { name: 'note', type: 'string', required: false }
const PLAN = { name: 'plan', type: 'string', minLength: 2, required: false, default: 'free' }

describe('call inputs', () => {
  let h: SqliteApp
  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
    await h.seed.workflow('wf-order', 'p-101', 'ws-sales', 'Order Flow')
    await h.db.insert(h.schema.workflowVersions).values({
      id: 'v-order-1',
      workflowId: 'wf-order',
      version: 1,
      ir: JSON.stringify({ nodes: [], edges: [], trigger: { inputs: [EMAIL, SEATS, NOTE, PLAN] } }),
      createdAt: T0,
    })
    await h.db
      .update(h.schema.workflows)
      .set({ currentVersionId: 'v-order-1' })
      .where(eq(h.schema.workflows.id, 'wf-order'))
  })

  const callIr = (data: Record<string, unknown>) => ({
    metadata: { name: 'In sales', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    nodes: [
      {
        id: 'call-1',
        type: 'sub_workflow',
        name: 'Call it',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { target: 'awaitstep', workflowId: 'wf-order', ...data },
      },
    ],
    edges: [],
    entryNodeId: 'call-1',
  })

  const read = async (who: string, path: string) => {
    const res = await h.app.request(`/api${path}`, h.as(who))
    return { status: res.status, body: await res.json() }
  }

  /** The save's warnings about Order Flow's inputs (it isn't deployed either, which is said too). */
  async function inputWarnings(data: Record<string, unknown>): Promise<string[]> {
    const res = await h.app.request(
      '/api/workflows/wf-sales/versions?projectId=p-101',
      h.as('u-ama', h.json({ ir: callIr(data) })),
    )
    expect(res.status).toBe(201)
    const { warnings = [] } = (await res.json()) as { warnings?: { message: string }[] }
    return warnings.map((w) => w.message).filter((m) => !m.includes('isn’t deployed'))
  }

  const inputsRead = (caller: string, query: string) =>
    read('u-ama', `/workflows/${caller}/page/call-inputs?projectId=p-101&${query}`)

  it('reads what the picked workflow takes, and nothing of one out of reach or of the other kind', async () => {
    expect(await inputsRead('wf-sales', 'kind=workflow&target=wf-order')).toEqual({
      status: 200,
      body: { inputs: [EMAIL, SEATS, NOTE, PLAN] },
    })
    // Ops's workflow can't reach Order Flow, which Sales doesn't share.
    expect(await inputsRead('wf-ops', 'kind=workflow&target=wf-order')).toEqual({
      status: 200,
      body: null,
    })
    // A Call Function never reads a workflow's inputs.
    expect(await inputsRead('wf-sales', 'kind=script&target=wf-order')).toEqual({
      status: 200,
      body: null,
    })
  })

  it('warns on save about inputs left out, names it does not take, and literals its rules refuse', async () => {
    expect(await inputWarnings({ inputs: { seats: 0, plan: 'p', colour: 'red' } })).toEqual([
      'Order Flow needs "email", which this call leaves out.',
      expect.stringMatching(/^Order Flow’s input "seats": /),
      expect.stringMatching(/^Order Flow’s input "plan": /),
      'Order Flow takes no input "colour".',
    ])
  })

  it('takes a call that sends what it needs, expressions included, without a warning', async () => {
    expect(await inputWarnings({ inputs: { email: '{{trigger.email}}', seats: 2 } })).toEqual([])
  })

  it('warns that a call sending nothing leaves out the required inputs, not the defaulted ones', async () => {
    expect(await inputWarnings({})).toEqual([
      'Order Flow needs "email", which this call leaves out.',
      'Order Flow needs "seats", which this call leaves out.',
    ])
  })

  it('does not judge a call written as code', async () => {
    expect(await inputWarnings({ input: '{ email: "a@b.co" }' })).toEqual([])
  })
})
