import { Hono, type Context } from 'hono'
import {
  CONNECTED_APP_KEEP_EXPIRED_MS,
  parseKeyPermissions,
  type ConnectedApp,
} from '@awaitstep/ir'
import type { ConnectedAppRevoked } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import { recordAudit } from '../lib/audit.js'
import { apiKeyRevoked } from '../lib/extension-hooks.js'
import { requireFeature } from '../lib/feature-switches.js'

// Connected apps: the agent apps a person connected, in every organization,
// and their own way to cut one off. Session only (the account router's
// requireSessionAuth); whose grants they are is decided in the statement.
// Each route carries the `agents` switch itself: a `use('*')` here would
// reach every /account route once mounted.

export const connectedApps = new Hono<AppEnv>()

connectedApps.get('/page/connected-apps', requireFeature('agents'), async (c) => {
  const rows = await c
    .get('db')
    .listConnectedApps(c.get('userId'), new Date().toISOString(), CONNECTED_APP_KEEP_EXPIRED_MS)
  const data: ConnectedApp[] = rows.map((row) => ({
    ...row,
    permissions: parseKeyPermissions(row.permissions) ?? {},
  }))
  return c.json({ data })
})

/** Every app the page lists, expired ones included. */
connectedApps.delete('/connected-apps', requireFeature('agents'), async (c) => {
  const revoked = await c
    .get('db')
    .revokeConnectedApps(
      c.get('userId'),
      null,
      new Date().toISOString(),
      CONNECTED_APP_KEEP_EXPIRED_MS,
    )
  await disconnected(c, revoked)
  return c.json({ count: revoked.length })
})

connectedApps.delete('/connected-apps/:id', requireFeature('agents'), async (c) => {
  const revoked = await c
    .get('db')
    .revokeConnectedApps(
      c.get('userId'),
      c.req.param('id'),
      new Date().toISOString(),
      CONNECTED_APP_KEEP_EXPIRED_MS,
    )
  if (revoked.length === 0) return c.json({ error: 'Not found' }, 404)
  await disconnected(c, revoked)
  return c.json({ count: 1 })
})

/** Tells caches the grants are gone, and logs each at its home place. */
async function disconnected(c: Context<AppEnv>, revoked: ConnectedAppRevoked[]): Promise<void> {
  await Promise.all(
    revoked.map((grant) =>
      apiKeyRevoked(c.get('db'), {
        organizationId: grant.organizationId,
        keyId: grant.id,
        keyHash: grant.keyHash,
      }),
    ),
  )
  await recordAudit(
    c,
    ...revoked.map((grant) => ({
      event: 'agent_app.revoke' as const,
      facts: { name: grant.name, reason: 'Disconnected by the person who connected it' },
      organizationId: grant.organizationId,
      projectId: grant.projectId,
      workspaceId: grant.workspaceId,
    })),
  )
}
