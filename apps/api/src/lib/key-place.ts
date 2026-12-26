import type { Context } from 'hono'
import {
  countGrants,
  grantsOutsideLevel,
  normalisePermissions,
  parseKeyPermissions,
  type KeyLevel,
  type KeyPermissions,
} from '@awaitstep/ir'
import type { ApiKeyTarget } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import type { AuditRecord } from './audit.js'

/** The addressed level as a key's home: where a whole key is changed or revoked from. */
export function keyHome(c: Context<AppEnv>, level: KeyLevel): ApiKeyTarget {
  if (level === 'workspace') return { level, workspaceId: c.get('workspaceId')! }
  if (level === 'project') return { level, projectId: c.get('projectId') }
  return { level, organizationId: c.get('organizationId') }
}

/** Where a key event is recorded: the home level the key belongs to. */
export function keyAuditPlace(
  c: Context<AppEnv>,
  level: KeyLevel,
): Pick<AuditRecord, 'projectId' | 'workspaceId'> {
  if (level === 'organization') return {}
  return {
    projectId: c.get('projectId'),
    workspaceId: level === 'workspace' ? c.get('workspaceId') : null,
  }
}

/** The grid a key of `level` may hold, or why it can't hold this one. */
export function keyGrid(
  level: KeyLevel,
  asked: Record<string, string[]>,
): { grid: KeyPermissions } | { problem: string } {
  const permissions = parseKeyPermissions(asked)
  if (!permissions) return { problem: 'Unknown resource or action' }
  const outside = grantsOutsideLevel(level, permissions)
  if (outside.length > 0) {
    return { problem: `Not available on this kind of key: ${outside.join(', ')}` }
  }
  const grid = normalisePermissions(level, permissions)
  if (countGrants(level, grid) === 0) return { problem: 'Pick at least one permission' }
  return { grid }
}
