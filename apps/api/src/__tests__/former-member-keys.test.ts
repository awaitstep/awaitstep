import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { presetPermissions } from '@awaitstep/ir'
import { useExtensionHooks } from '../lib/extension-hooks.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// Someone's keys and agent apps end with their membership, however it ended,
// and being invited back brings none of them back.

let h: SqliteApp
let gusKey: RequestInit
let dropped: string[]

beforeEach(async () => {
  dropped = []
  h = createSqliteApp({
    withDatabase: () => [
      { id: 'listener', hooks: { apiKeyRevoked: async ({ keyId }) => void dropped.push(keyId) } },
    ],
  })
  await seedAcme(h)
  const ops = { level: 'workspace', projectId: 'p-101', workspaceId: 'ws-ops' } as const
  gusKey = await h.seed.key('k-gus', 'u-gus', ops, presetPermissions('workspace', 'read'))
  await h.seed.key('g-gus', 'u-gus', ops, presetPermissions('workspace', 'read'))
  await h.db
    .update(h.schema.apiKeys)
    .set({ source: 'oauth', oauthClientId: 'https://agent.example/client.json' })
    .where(eq(h.schema.apiKeys.id, 'g-gus'))
})
afterEach(() => useExtensionHooks([]))

const withKey = async () => (await h.app.request('/api/workflows', gusKey)).status

describe('when someone’s membership ends', () => {
  it.each([
    ['removed by an admin', '/api/members/u-gus?org=acme', 'u-ben', 'DELETE', 'Its creator was removed'], // prettier-ignore
    ['leaving', '/api/account/orgs/org-acme/leave', 'u-gus', 'POST', 'Its creator left'],
  ])('ends their keys for good: %s', async (_how, path, as, method, reason) => {
    expect(await withKey()).toBe(200)
    expect((await h.app.request(path, h.as(as, { method }))).status).toBe(200)
    expect(await withKey()).toBe(401)
    expect(dropped.sort()).toEqual(['g-gus', 'k-gus'])
    expect(
      h.sqlite
        .prepare(
          `SELECT event, target, detail, workspace_id FROM audit_events WHERE event LIKE '%.revoke' ORDER BY event`,
        )
        .all(),
    ).toEqual([
      {
        event: 'agent_app.revoke',
        target: 'g-gus',
        detail: `${reason} · Dashboard`,
        workspace_id: 'ws-ops',
      },
      {
        event: 'api_key.revoke',
        target: 'k-gus',
        detail: `${reason} · Dashboard`,
        workspace_id: 'ws-ops',
      },
    ])

    await h.seed.member('u-gus', 'org-acme', 'member')
    await h.seed.workspaceGrant('ws-ops', 'u-gus', 'editor')
    expect(await withKey()).toBe(401)
    expect(await h.adapter.listConnectedApps('u-gus', new Date().toISOString(), 0)).toEqual([])
  })
})
