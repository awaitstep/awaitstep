import type { KeyLevel, KeyPermissions } from './key-permissions.js'

/** A row of an access keys table, on an organization's, a project's or a workspace's page. */
export interface KeyTableRow {
  id: string
  level: KeyLevel
  name: string
  /** 'oauth': an agent app someone connected, not a key with a secret. */
  source: 'key' | 'oauth'
  keyPrefix: string
  /** The secret's last four characters, for whoever manages keys there. */
  keySuffix?: string
  permissions: KeyPermissions
  expiresAt: string | null
  lastUsedAt: string | null
  createdByName: string | null
  /** Whether it is the viewer's own: a key acts with its creator's access. */
  mine: boolean
  /** The live places it reaches: how many, and the first two by name. */
  reaches: { count: number; first: string[] }
}

export interface KeyTablePage {
  data: KeyTableRow[]
  nextCursor: string | null
  /** With the first page: the table's keys, and those not past their expiry. */
  counts: { total: number; active: number } | null
}
