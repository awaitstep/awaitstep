import type { Context } from 'hono'
import type { EndedKey } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import type { AuditRecord } from './audit.js'
import { apiKeyRevoked } from './extension-hooks.js'

/**
 * After someone's membership ended and took their keys with it: tells caches
 * each key is gone, and answers the log entries, one per key at its home place.
 */
export async function keysEnded(
  c: Context<AppEnv>,
  organizationId: string,
  keys: readonly EndedKey[],
  reason: string,
): Promise<AuditRecord[]> {
  await Promise.all(
    keys.map((key) =>
      apiKeyRevoked(c.get('db'), { organizationId, keyId: key.id, keyHash: key.keyHash }),
    ),
  )
  return keys.map((key) => ({
    event: key.source === 'oauth' ? 'agent_app.revoke' : 'api_key.revoke',
    facts: { name: key.name, reason },
    organizationId,
    projectId: key.projectId,
    workspaceId: key.workspaceId,
  }))
}
