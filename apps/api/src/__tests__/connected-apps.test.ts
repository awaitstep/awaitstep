import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { presetPermissions, type ConnectedApp, type InboxPage } from '@awaitstep/ir'
import { useExtensionHooks } from '../lib/extension-hooks.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// Connected apps: each person sees and cuts off the agent apps they
// connected, and only those; an admin cutting one off from a keys page tells
// the person who connected it.

const CLIENT_ID = 'https://agent.example/client.json'

const DAY = 24 * 60 * 60 * 1000

let h: SqliteApp

const MCP = {
  resource: 'https://app.example/api/mcp',
  tokens: async (request: Request) => {
    const token = request.headers.get('authorization')?.match(/^Bearer agent-(.+)$/)?.[1]
    return token ? { grantId: token, clientId: CLIENT_ID } : null
  },
  challenge: async () => 'Bearer resource_metadata="https://app.example/.well-known/x"',
}

/** A fresh Acme with Gus's app in Ops and Ama's in Sales. Gus is an Editor in Ops; Ama owns Acme. */
async function acme(options: Parameters<typeof createSqliteApp>[0] = {}) {
  h = createSqliteApp({ mcp: MCP, ...options })
  await seedAcme(h)
  await agentApp('g-gus', 'u-gus', 'ws-ops')
  await agentApp('g-ama', 'u-ama', 'ws-sales')
}

beforeEach(() => acme())
afterEach(() => useExtensionHooks([]))

async function agentApp(id: string, userId: string, workspaceId: string) {
  await h.seed.key(
    id,
    userId,
    { level: 'workspace', projectId: 'p-101', workspaceId },
    presetPermissions('workspace', 'read'),
  )
  await h.db
    .update(h.schema.apiKeys)
    .set({ source: 'oauth', oauthClientId: CLIENT_ID, name: 'Claude Code' })
    .where(eq(h.schema.apiKeys.id, id))
}

const list = async (as: string): Promise<ConnectedApp[]> => {
  const res = await h.app.request('/api/account/page/connected-apps', h.as(as))
  expect(res.status).toBe(200)
  return (await res.json()).data
}

const disconnect = (as: string, id?: string) =>
  h.app.request(
    id ? `/api/account/connected-apps/${id}` : '/api/account/connected-apps',
    h.as(as, { method: 'DELETE' }),
  )

/** An MCP call as the agent app holding that grant. */
const agentCall = (grantId: string) =>
  h.app.request('/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer agent-${grantId}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  })

const inbox = async (as: string): Promise<InboxPage> =>
  (await h.app.request('/api/notifications?org=acme', h.as(as))).json()

const disconnectedNotes = async (as: string) =>
  (await inbox(as)).data.filter((n) => n.event === 'agent_app.disconnected')

const setGrant = (id: string, values: Record<string, unknown>) =>
  h.db.update(h.schema.apiKeys).set(values).where(eq(h.schema.apiKeys.id, id))

interface AuditRow {
  level: string
  project_id: string | null
  workspace_id: string | null
  detail: string | null
}
const auditOf = (event: string): AuditRow[] =>
  h.sqlite
    .prepare('SELECT level, project_id, workspace_id, detail FROM audit_events WHERE event = ?')
    .all(event) as AuditRow[]

describe('Connected apps', () => {
  it('lists only the agent apps the person connected, with where each works', async () => {
    const gus = await list('u-gus')
    expect(gus).toHaveLength(1)
    expect(gus[0]).toMatchObject({
      id: 'g-gus',
      appName: 'Claude Code',
      organizationName: 'Acme',
      places: [{ kind: 'workspace', name: 'Ops', projectName: 'Project 101' }],
      permissions: presetPermissions('workspace', 'read'),
    })
    // An admin of the place doesn't see it here: that's the keys page.
    expect((await list('u-ama')).map((a) => a.id)).toEqual(['g-ama'])
    expect(await list('u-fay')).toEqual([])
  })

  it('lets the person cut off their own app, which is refused on its next call', async () => {
    expect((await agentCall('g-gus')).status).toBe(200)
    expect((await disconnect('u-gus', 'g-ama')).status).toBe(404)
    expect((await agentCall('g-ama')).status).toBe(200)
    expect((await disconnect('u-gus', 'g-gus')).status).toBe(200)
    expect((await agentCall('g-gus')).status).toBe(401)
    expect(await list('u-gus')).toEqual([])
  })

  it('disconnects all of the person’s apps and nobody else’s', async () => {
    await agentApp('g-ama-2', 'u-ama', 'ws-ops')
    expect(await (await disconnect('u-ama')).json()).toEqual({ count: 2 })
    expect(await list('u-ama')).toEqual([])
    expect((await list('u-gus')).map((a) => a.id)).toEqual(['g-gus'])
  })

  it('names no place the person can no longer open', async () => {
    // Gus's app still reaches Sales, a workspace he has no role in (removed, say).
    await h.db.insert(h.schema.apiKeyWorkspaces).values({ keyId: 'g-gus', workspaceId: 'ws-sales' })
    const [gus] = await list('u-gus')
    expect(gus.places).toEqual([
      { kind: 'workspace', name: 'Ops', projectName: 'Project 101' },
      { kind: 'workspace', name: null, projectName: null },
    ])
  })

  it('keeps an ended app listed for 30 days, and Remove takes it off', async () => {
    await setGrant('g-gus', { expiresAt: new Date(Date.now() - DAY).toISOString() })
    await agentApp('g-gus-old', 'u-gus', 'ws-ops')
    await setGrant('g-gus-old', { expiresAt: new Date(Date.now() - 31 * DAY).toISOString() })
    expect((await list('u-gus')).map((a) => a.id)).toEqual(['g-gus'])
    // Past the 30 days it is gone from the page, and the page's actions don't reach it.
    expect((await disconnect('u-gus', 'g-gus-old')).status).toBe(404)
    expect((await disconnect('u-gus', 'g-gus')).status).toBe(200)
    expect(await list('u-gus')).toEqual([])
  })

  it('leaves out apps in organizations the person has left', async () => {
    await agentApp('g-ama-globex', 'u-ama', 'ws-sales')
    await setGrant('g-ama-globex', { organizationId: 'org-globex' })
    expect((await list('u-ama')).map((a) => a.id).sort()).toEqual(['g-ama', 'g-ama-globex'])
    await h.db
      .delete(h.schema.member)
      .where(
        and(eq(h.schema.member.userId, 'u-ama'), eq(h.schema.member.organizationId, 'org-globex')),
      )
    expect((await list('u-ama')).map((a) => a.id)).toEqual(['g-ama'])
    expect(await (await disconnect('u-ama')).json()).toEqual({ count: 1 })
  })

  it('logs a disconnect where the app worked, and tells caches it is gone', async () => {
    const seen: string[] = []
    await acme({
      withDatabase: () => [
        { id: 'listener', hooks: { apiKeyRevoked: async ({ keyId }) => void seen.push(keyId) } },
      ],
    })
    expect((await disconnect('u-gus', 'g-gus')).status).toBe(200)
    expect(seen).toEqual(['g-gus'])
    expect(auditOf('agent_app.revoke')).toEqual([
      expect.objectContaining({ level: 'workspace', project_id: 'p-101', workspace_id: 'ws-ops' }),
    ])
  })

  it.each([
    ['GET', '/api/account/page/connected-apps'],
    ['DELETE', '/api/account/connected-apps'],
    ['DELETE', '/api/account/connected-apps/g-gus'],
  ])('is off where the instance lets no agent app in: %s %s', async (method, path) => {
    await acme({ disabledFeatures: ['agents'] })
    expect((await h.app.request(path, h.as('u-gus', { method }))).status).toBe(403)
  })

  it('is the person’s alone: no access key reaches it', async () => {
    const res = await h.app.request('/api/account/page/connected-apps', {
      headers: { authorization: 'Bearer agent-g-ama' },
    })
    expect(res.status).toBe(403)
  })
})

describe('agent apps on the keys pages', () => {
  const opsKeys = '/api/api-keys/g-gus?org=acme&project=project-101&workspace=ops'

  it('marks an agent app in the workspace’s keys table', async () => {
    const res = await h.app.request('/api/workspaces/ws-ops/page/keys/own', h.as('u-ama'))
    const rows: { id: string; source: string }[] = (await res.json()).data
    expect(rows.find((r) => r.id === 'g-gus')?.source).toBe('oauth')
  })

  it('tells the person who connected it when an admin cuts it off', async () => {
    expect((await h.app.request(opsKeys, h.as('u-ben', { method: 'DELETE' }))).status).toBe(200)
    expect((await agentCall('g-gus')).status).toBe(401)
    const note = (await inbox('u-gus')).data.find((n) => n.event === 'agent_app.disconnected')
    expect(note).toMatchObject({
      title: 'Ben Okoro disconnected Claude Code from Ops',
      link: { label: 'Connected apps', to: { kind: 'account', page: 'apps' } },
      needsAction: false,
    })
    // Only the person who connected it is told: not the admin who did it, nor the owner.
    expect(await disconnectedNotes('u-ben')).toEqual([])
    expect(await disconnectedNotes('u-ama')).toEqual([])
  })

  it('says when one place took it away and it still works in another', async () => {
    // Dan, a member of the whole project, connected one app to both workspaces.
    await agentApp('g-dan', 'u-dan', 'ws-ops')
    await h.db.insert(h.schema.apiKeyWorkspaces).values({ keyId: 'g-dan', workspaceId: 'ws-sales' })
    const scope = (workspace: string) =>
      h.app.request(
        `/api/api-keys/g-dan/scope?org=acme&project=project-101&workspace=${workspace}`,
        h.as('u-ben', { method: 'DELETE' }),
      )
    expect((await scope('ops')).status).toBe(200)
    expect((await agentCall('g-dan')).status).toBe(200)
    expect((await scope('sales')).status).toBe(200)
    expect((await agentCall('g-dan')).status).toBe(401)
    expect(auditOf('agent_app.revoke').map((row) => row.detail)).toEqual([
      'Only in Ops; it still works elsewhere · Disconnected from Access keys · Dashboard',
      'Disconnected from Access keys · Dashboard',
    ])
    // A note for each place it was cut off from.
    expect((await disconnectedNotes('u-dan')).map((n) => n.title).sort()).toEqual([
      'Ben Okoro disconnected Claude Code from Ops',
      'Ben Okoro disconnected Claude Code from Sales',
    ])
  })
})
