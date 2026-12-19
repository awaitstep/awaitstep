import { sqliteTable, text, index, primaryKey, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { projects } from './projects.js'
import { organization } from './auth.js'
import { workspaces } from './workspaces.js'

export const apiKeys = sqliteTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    // Every key belongs to exactly one organization — its binding. A key is
    // never reusable by another org; set at all three levels (a project/
    // workspace key's org is its project's org, denormalised here).
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    // Which IR catalog the key is checked by, and which scope set it carries:
    // 'organization' reaches the whole org and has no scope rows; 'project'
    // carries a set in api_key_projects; 'workspace' a set in
    // api_key_workspaces (all workspaces in one project). "Multi-scope" is a
    // set of >1; single-scope is a set of one — the same code path.
    level: text('level').$type<'organization' | 'project' | 'workspace'>().notNull(),
    // The key that minted this one, when a key did: revoking or expiring the
    // parent stops it too.
    parentKeyId: text('parent_key_id').references((): AnySQLiteColumn => apiKeys.id, {
      onDelete: 'cascade',
    }),
    createdBy: text('created_by').notNull(),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    keyPrefix: text('key_prefix').notNull(),
    // The secret's last four characters, for "ask_p1…a71d"; null on keys minted before B3.
    keySuffix: text('key_suffix'),
    // The coarse scopes keys were checked by before B3, kept filled from
    // `permissions` until the Phase-2 cleanup drops the column.
    scopes: text('scopes').notNull(),
    // The grid: `{ "<resource>": ["<action>", …] }` from @awaitstep/ir's
    // catalog for the key's level. What auth checks.
    permissions: text('permissions').notNull().default('{}'),
    expiresAt: text('expires_at'),
    lastUsedAt: text('last_used_at'),
    // The whole-key kill-switch: the owner revokes every scope at once. A
    // key is also dead once its last live scope row is revoked (then this is
    // stamped too), so request-time auth need only read this and the set.
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
    // 'oauth': a grant an agent app got by signing someone in (MCP). It has
    // no usable secret; the app's access token names it by id.
    source: text('source').$type<'key' | 'oauth'>().notNull().default('key'),
    oauthClientId: text('oauth_client_id'),
    // The session that approved it, until its first token is issued: while
    // set, that session's authorization uses this grant; after, it asks again.
    oauthSessionId: text('oauth_session_id'),
  },
  (table) => [
    index('idx_api_keys_oauth_session').on(table.oauthSessionId),
    index('idx_api_keys_oauth_client').on(table.oauthClientId, table.createdBy),
    index('idx_api_keys_organization_id').on(table.organizationId),
    index('idx_api_keys_parent_key_id').on(table.parentKeyId),
  ],
)

// The projects a project-level key reaches — one row per project. Each row
// carries its own `revoked_at`: a project revokes its own access from its own
// key page without touching the others (per-consumer revoke). The key is dead
// once no row is live. Every project_id belongs to the key's organization.
export const apiKeyProjects = sqliteTable(
  'api_key_projects',
  {
    keyId: text('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    revokedAt: text('revoked_at'),
  },
  (table) => [
    primaryKey({ columns: [table.keyId, table.projectId] }),
    index('idx_api_key_projects_project').on(table.projectId),
  ],
)

// The workspaces a workspace-level key reaches — all within one project. Same
// per-consumer revoke as api_key_projects; the owning project is that of its
// workspaces (read through a join, never stored twice).
export const apiKeyWorkspaces = sqliteTable(
  'api_key_workspaces',
  {
    keyId: text('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    revokedAt: text('revoked_at'),
  },
  (table) => [
    primaryKey({ columns: [table.keyId, table.workspaceId] }),
    index('idx_api_key_workspaces_workspace').on(table.workspaceId),
  ],
)
