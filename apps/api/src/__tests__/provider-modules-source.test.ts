import { beforeEach, describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// What Code shows for a workflow whose step imports the Cloudflare
// primitives: the neutral bundle carries the provider's module, so the
// saved-files check resolves the import.

const PROJECT = 'projectId=p-101'

let h: SqliteApp

async function call(path: string, init: RequestInit = {}) {
  return h.app.request(`/api${path}`, h.as('u-ama', init))
}

function stepIr(code: string) {
  return {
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
        name: 'Load',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { code },
      },
    ],
    edges: [],
    entryNodeId: 'step-1',
    runtime: { resources: [{ name: 'DB', kind: 'd1', provider: 'cloudflare' }] },
  }
}

describe('source read with a Cloudflare primitive import', () => {
  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
  })

  it('resolves #awaitstep/cloudflare and types the binding it reads', async () => {
    const code = [
      "import { d1 } from '#awaitstep/cloudflare'",
      'export default async function Load({ env }) {',
      "  return d1(env, 'DB').prepare('select 1').first()",
      '}',
    ].join('\n')
    const saved = await call(
      `/workflows/wf-sales/versions?${PROJECT}`,
      h.json({ ir: stepIr(code) }),
    )
    expect([200, 201]).toContain(saved.status)

    const res = await call(`/workflows/wf-sales/source?${PROJECT}`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      files: { path: string; source: string }[]
      diagnostics: { message: string }[]
    }
    const messages = body.diagnostics.map((d) => d.message)
    expect(messages.filter((m) => m.includes('Cannot resolve'))).toEqual([])
    expect(body.files.map((f) => f.path)).toContain('awaitstep/cloudflare.ts')
    expect(body.files.find((f) => f.path === 'awaitstep/env.ts')?.source).toContain(
      'DB: D1Database;',
    )
  })
})
