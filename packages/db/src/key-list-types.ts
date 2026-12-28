import type { PaginationParams } from './pagination.js'

/** A row of an access keys table. */
export interface KeyListRow {
  id: string
  level: 'organization' | 'project' | 'workspace'
  name: string
  /** 'oauth': an agent app's grant, which has no secret anyone holds. */
  source: 'key' | 'oauth'
  keyPrefix: string
  keySuffix: string | null
  /** The grid as stored. */
  permissions: string
  expiresAt: string | null
  lastUsedAt: string | null
  createdByName: string | null
  /** Whether it is the viewer's own: a key acts with its creator's access. */
  mine: boolean
  /** The live places it reaches: how many, and the first two by name. */
  reaches: { count: number; first: string[] }
}

export interface KeyListPage {
  data: KeyListRow[]
  nextCursor: string | null
  /** With the first page: the list's keys, and those not past their expiry. */
  counts: { total: number; active: number } | null
}

/** Whose keys a table lists, and which of them. */
export type KeyListOf =
  | { list: 'organization'; organizationId: string }
  /** The project's own keys. */
  | { list: 'project'; projectId: string }
  /** Multi-project keys that reach the project. */
  | { list: 'reaching-project'; projectId: string }
  /** The workspace's own keys. */
  | { list: 'workspace'; workspaceId: string }
  /** Multi-workspace keys that reach the workspace. */
  | { list: 'shared-with-workspace'; workspaceId: string }
  /** Project keys, which work in every workspace. */
  | { list: 'workspace-project'; workspaceId: string }

export interface KeyListQuery extends PaginationParams {
  now: string
  viewerId: string
  /** An organization admin reads every place a key reaches; anyone else only the one the list is for. */
  everyPlace: boolean
  /** Whether the viewer manages keys there: only then is a secret's last characters read. */
  withSuffix: boolean
}

/** The access keys tables; `DatabaseAdapter` has each. */
export interface KeyListReads {
  listKeyRows(of: KeyListOf, query: KeyListQuery): Promise<KeyListPage>
}
