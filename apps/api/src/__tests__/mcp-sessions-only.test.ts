import { beforeEach, describe, expect, it } from 'vitest'
import { presetPermissions } from '@awaitstep/ir'
import { KEYS_NOT_ACCEPTED } from '../middleware/auth.js'
import { NOT_AN_AGENT_TOKEN } from '../mcp/server.js'
import { seedAcme, type SqliteApp } from './sqlite-app.js'
import { agentGrant, answerJson, callTool, createAgentApp, postMcp } from './fixtures/mcp-agent.js'

// An entry that takes sessions only is where people sign an agent app in. The
// app's tools work there, through the MCP endpoint and nowhere else.

let h: SqliteApp

beforeEach(async () => {
  h = createAgentApp(undefined, 'sessions')
  await seedAcme(h)
  await agentGrant(h, 'g-read', { level: 'workspace', workspaceId: 'ws-sales' }, 'read')
  await agentGrant(h, 'g-full', { level: 'workspace', workspaceId: 'ws-sales' }, 'full')
})

const direct = (path: string, token: string) =>
  h.app.request(path, { headers: { authorization: `Bearer ${token}` } })

describe('agent apps on an entry that takes sessions only', () => {
  it('lets a tool do what the app may do, and nothing more', async () => {
    const create = { name: 'From an app', kind: 'workflow', workspaceId: 'ws-sales' }
    answerJson(await callTool(h, 'g-read', 'list_workflows', { workspaceId: 'ws-sales' }))
    expect((await callTool(h, 'g-read', 'create_workflow', create)).isError).toBe(true)
    answerJson(await callTool(h, 'g-full', 'create_workflow', create))
    // Another workspace's stay out of reach.
    const other = await callTool(h, 'g-full', 'list_workflows', { workspaceId: 'ws-ops' })
    expect(other.isError).toBe(true)
  })

  it('refuses the same token sent straight to the API', async () => {
    const path = '/api/workflows?workspaceId=ws-sales'
    const res = await direct(path, 'agent-g-full')
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: KEYS_NOT_ACCEPTED })
    // Also right after a tool call was let in: nothing is remembered about the token.
    answerJson(await callTool(h, 'g-full', 'list_workflows', { workspaceId: 'ws-sales' }))
    expect((await direct(path, 'agent-g-full')).status).toBe(401)
  })

  it('lets no access key in through the MCP endpoint', async () => {
    const everything = presetPermissions('organization', 'full')
    await h.seed.key('k-plain', 'u-ama', { level: 'organization' }, everything)
    const res = await h.app.request('/api/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer ask_k-plain', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: NOT_AN_AGENT_TOKEN })
  })

  it('refuses an app whose access was taken away', async () => {
    await h.db.delete(h.schema.apiKeys)
    const res = await postMcp(h, 'g-full', { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(res.status).toBe(401)
  })
})
