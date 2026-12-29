import type { ApiCreatedKey, ApiWorkspaceKeyCount, KeySlugs } from '../../../lib/dashboard-api'
import type {
  ApiKey,
  CreatedKey,
  KeyExpiry,
  KeyExpiryPreset,
  KeyTableData,
  NewKeyInput,
  WorkspaceKeyCount,
} from '../../../types/dashboard/api-keys'
import type {
  KeyLevel,
  KeyPermissions,
  KeyTablePage,
  KeyTableRow,
  WorkspaceColour,
} from '@awaitstep/ir'

// Access key rows → what the keys pages render: the "ask_xxxxxxxx…a71d" display
// from the stored prefix and suffix.

const HOUR_MS = 3_600_000

const EXPIRY_HOURS: Record<KeyExpiryPreset, number | null> = {
  '1h': 1,
  '12h': 12,
  '1d': 24,
  '7d': 7 * 24,
  '30d': 30 * 24,
  never: null,
}

export function toApiKey({ keyPrefix, keySuffix, createdByName, ...row }: KeyTableRow): ApiKey {
  return {
    ...row,
    prefix: `${keyPrefix}…${keySuffix ?? ''}`,
    createdByName: createdByName ?? '',
  }
}

/** The loaded pages as one table; the counts come with the first. */
export function toKeyTable(pages: KeyTablePage[]): KeyTableData {
  const counts = pages[0]?.counts
  return {
    keys: pages.flatMap((page) => page.data.map(toApiKey)),
    total: counts?.total ?? 0,
    active: counts?.active ?? 0,
  }
}

export function toWorkspaceKeyCount({ workspace, count }: ApiWorkspaceKeyCount): WorkspaceKeyCount {
  return { workspace: { ...workspace, colour: workspace.colour as WorkspaceColour }, count }
}

export function toCreatedKey(res: ApiCreatedKey): CreatedKey {
  const { key, name, level, permissions } = res
  return { key: { name, level, permissions }, secret: key }
}

/** The dialog's "Expires" choice as the instant the API stores, from `now`. */
export function expiresAtOf(expires: KeyExpiry, now = new Date()): string | null {
  if (typeof expires === 'object') return expires.at.toISOString()
  const hours = EXPIRY_HOURS[expires]
  return hours === null ? null : new Date(now.getTime() + hours * HOUR_MS).toISOString()
}

/**
 * The address and body for `POST /api-keys`, from the dialog's input. The
 * address (`project`/`workspace` slugs) is the key's home; the body carries
 * its level and, for a multi-scope key, the picked `projectIds`/`workspaceIds`.
 */
export function toCreateKeyRequest(
  org: string,
  input: NewKeyInput,
): {
  slugs: KeySlugs
  body: {
    name: string
    level: KeyLevel
    permissions: KeyPermissions
    expiresAt: string | null
    projectIds?: string[]
    workspaceIds?: string[]
  }
} {
  return {
    slugs: { org, project: input.project, workspace: input.workspace },
    body: {
      name: input.name.trim(),
      level: input.level,
      permissions: input.permissions,
      expiresAt: expiresAtOf(input.expires),
      ...(input.projectIds ? { projectIds: input.projectIds } : {}),
      ...(input.workspaceIds ? { workspaceIds: input.workspaceIds } : {}),
    },
  }
}
