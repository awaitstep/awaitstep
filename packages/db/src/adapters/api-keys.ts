import {
  eq,
  desc,
  inArray,
  isNull,
  ne,
  and,
  or,
  lt,
  gt,
  sql,
  aliasedTable,
  type SQL,
  type AnyColumn,
} from 'drizzle-orm'
import type {
  ApiKey,
  ApiKeyAuth,
  ApiKeyListItem,
  ApiKeyRecord,
  ApiKeyProjectScope,
  ApiKeyScopedRows,
  ApiKeyScopeTarget,
  ApiKeyTarget,
  ApiKeyWorkspaceScope,
  CreateApiKeyData,
  KeyPlace,
  KeyReachRow,
  LiveOAuthGrant,
  PendingOAuthGrant,
  RevokedApiKey,
  WorkspaceChip,
  WorkspaceKeyCount,
} from '../types.js'
import { atomicallyReturning } from './atomic.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  isoText,
  jsonArrayOf,
  jsonArrayOfValues,
  readJsonArray,
  type Dialect,
} from './json-array.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import { boundFields } from './insert-where.js'
import { KeyFields, type ApiKeyTables } from './key-fields.js'
import type { RoleFields } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export type { ApiKeyTables }

/** A scope-set row as the JSON aggregate carries it back. */
interface ProjectScopeRow {
  projectId: string
  projectName: string | null
  projectSlug: string | null
  revokedAt: string | null
}
interface WorkspaceScopeRow {
  id: string
  slug: string
  name: string
  colour: string
  revokedAt: string | null
}
interface ListedRow {
  key: ApiKeyRecord
  createdByName: string | null
  projectScopes: unknown
  workspaceScopes: unknown
  /**
   * Whether the key lives at the place listed (1) or only reaches it (0): the
   * statement's own home rule, never read off the scope sets above, which a
   * restriction may have narrowed. Absent where a list has no such split.
   */
  own?: number
}

/**
 * Narrows the named scope set a listing discloses to a single slice. A
 * consumer that is not an organization admin may see only its own slice of a
 * bundle reaching it, never the sibling projects/workspaces it also reaches.
 */
interface ScopeRestriction {
  projectId?: SQL | unknown
  workspaceId?: SQL | unknown
}

/**
 * Access keys at three levels. A key carries one organization (its binding),
 * one `level` (which @awaitstep/ir catalog it is checked by), and a SET of
 * scopes in a join table: `api_key_projects` for a project-level key,
 * `api_key_workspaces` for a workspace-level key, none for an organization
 * key. Each scope row carries its own `revoked_at`, so a project (or
 * workspace) revokes its own access without touching the others; the key
 * dies when its last live scope is revoked. A single-scope key is a set of
 * one — the same code path.
 *
 * A key's HOME — the page it is managed from — is its level's place when its
 * scope set is one, and one level up when it is more than one: a multi-project
 * key lives at the organization, a multi-workspace key at its project. Home is
 * read off the TOTAL number of scope rows (revoked included), which a revoke
 * never changes, so a key never migrates pages as consumers drop out.
 */
/** What a scoped key's creation needs beside its row. */
interface KeyScope {
  /** A project that exists whenever the scope is valid: the row the key's INSERT selects from. */
  anchorProjectId: string
  /** "The creator opens every scope in the set", as a condition. */
  allOpen: SQL
  /** The scope rows' INSERT, running only once the key is `minted`. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle's handle and pending insert
  rows: (tx: any, minted: SQL) => any
}

export class ApiKeysAdapter {
  private table: AnyTable
  private keys: KeyFields

  constructor(
    private db: AnyTable,
    private t: ApiKeyTables,
    private dialect: Dialect,
    private roles?: RoleFields,
  ) {
    this.table = t.apiKeys
    this.keys = new KeyFields(t)
  }

  // ---- scope-set SQL fragments --------------------------------------------

  /**
   * The project a workspace-level key belongs to (its workspaces are all of
   * one project), from a live, creator-accessible workspace; null otherwise.
   * Request-time auth carries it so a workspace key's reads stay confined to
   * its project even on org-level routes it reaches through its cells.
   */
  private workspaceKeyProjectId(kId: SQL | unknown, createdBy: SQL | unknown): SQL {
    const a = aliasedTable(this.t.apiKeyWorkspaces, 'wkpr')
    const w = aliasedTable(this.t.workspaces, 'wkprw')
    const p = aliasedTable(this.t.projects, 'wkprp')
    const access = this.roles
      ? sql` and ${this.roles.workspaceRoleOf(createdBy, { organizationId: p.organizationId, projectId: p.id, workspaceId: a.workspaceId })} is not null`
      : sql``
    return sql`(select ${w.projectId} from ${aliasedFrom(a)} inner join ${aliasedFrom(w)} on ${w.id} = ${a.workspaceId} inner join ${aliasedFrom(p)} on ${p.id} = ${w.projectId} where ${a.keyId} = ${kId} and ${a.revokedAt} is null${access} limit 1)`
  }

  /**
   * Live project ids of key `kId` that its creator can STILL open — what
   * request-time auth matches against. A slice the creator lost access to
   * drops out, so a key whose creator can open none of its scopes authorizes
   * nothing (the middleware refuses an empty set), closing even the org-level
   * reads it held through its cells.
   */
  private liveProjectIdsJson(kId: SQL | unknown, createdBy: SQL | unknown): SQL<string> {
    const a = aliasedTable(this.t.apiKeyProjects, 'lpj')
    const p = aliasedTable(this.t.projects, 'lpjp')
    const access = this.roles
      ? sql` and ${this.roles.projectVisible(createdBy, { organizationId: p.organizationId, projectId: a.projectId })}`
      : sql``
    return sql<string>`(select ${jsonArrayOfValues(this.dialect, sql`${a.projectId}`)} from ${aliasedFrom(a)} inner join ${aliasedFrom(p)} on ${p.id} = ${a.projectId} where ${a.keyId} = ${kId} and ${a.revokedAt} is null${access})`
  }

  private liveWorkspaceIdsJson(kId: SQL | unknown, createdBy: SQL | unknown): SQL<string> {
    const a = aliasedTable(this.t.apiKeyWorkspaces, 'lwj')
    const w = aliasedTable(this.t.workspaces, 'lwjw')
    const p = aliasedTable(this.t.projects, 'lwjp')
    const access = this.roles
      ? sql` and ${this.roles.workspaceRoleOf(createdBy, { organizationId: p.organizationId, projectId: p.id, workspaceId: a.workspaceId })} is not null`
      : sql``
    return sql<string>`(select ${jsonArrayOfValues(this.dialect, sql`${a.workspaceId}`)} from ${aliasedFrom(a)} inner join ${aliasedFrom(w)} on ${w.id} = ${a.workspaceId} inner join ${aliasedFrom(p)} on ${p.id} = ${w.projectId} where ${a.keyId} = ${kId} and ${a.revokedAt} is null${access})`
  }

  /**
   * A listed key's project scope set (revoked rows included), named. Full by
   * default; `onlyProjectId` narrows it to that single slice — all a consumer
   * that is not an organization admin may see of a bundle reaching it, so the
   * sibling projects the bundle also reaches are not disclosed to it.
   */
  private projectScopeSetJson(kId: SQL | unknown, onlyProjectId?: SQL | unknown): SQL<string> {
    const a = aliasedTable(this.t.apiKeyProjects, 'psa')
    const p = aliasedTable(this.t.projects, 'psp')
    const only = onlyProjectId === undefined ? sql`` : sql` and ${a.projectId} = ${onlyProjectId}`
    return sql<string>`(select ${jsonArrayOf(
      this.dialect,
      {
        projectId: sql`${a.projectId}`,
        projectName: sql`${p.name}`,
        projectSlug: sql`${p.slug}`,
        revokedAt: isoText(this.dialect, a.revokedAt),
      },
      sql`${p.name}`,
    )} from ${aliasedFrom(a)} left join ${aliasedFrom(p)} on ${p.id} = ${a.projectId} where ${a.keyId} = ${kId}${only})`
  }

  /**
   * A listed key's workspace scope set (revoked rows included), named. Full by
   * default; `onlyWorkspaceId` narrows it to that single slice — all a consumer
   * that is not an organization admin may see of a bundle reaching it, so the
   * sibling workspaces the bundle also reaches are not disclosed to it.
   */
  private workspaceScopeSetJson(kId: SQL | unknown, onlyWorkspaceId?: SQL | unknown): SQL<string> {
    const a = aliasedTable(this.t.apiKeyWorkspaces, 'wsa')
    const w = aliasedTable(this.t.workspaces, 'wsw')
    const only =
      onlyWorkspaceId === undefined ? sql`` : sql` and ${a.workspaceId} = ${onlyWorkspaceId}`
    return sql<string>`(select ${jsonArrayOf(
      this.dialect,
      {
        id: sql`${w.id}`,
        slug: sql`${w.slug}`,
        name: sql`${w.name}`,
        colour: sql`${w.colour}`,
        revokedAt: isoText(this.dialect, a.revokedAt),
      },
      sql`${w.name}`,
    )} from ${aliasedFrom(a)} left join ${aliasedFrom(w)} on ${w.id} = ${a.workspaceId} where ${a.keyId} = ${kId}${only})`
  }

  // ---- create -------------------------------------------------------------

  /**
   * Mints a key with its whole scope set. An organization key is written as
   * is. A project/workspace key is minted only if its creator can open EVERY
   * scope in the set (all-or-nothing), checked in the key's own INSERT; the
   * key row and all its scope rows are written as one unit. Null when the
   * creator fails the authorization — the request-time scope middleware
   * re-checks each place per request.
   */
  async create(data: CreateApiKeyData): Promise<ApiKey | null> {
    const row: ApiKey = {
      id: data.id,
      organizationId: data.organizationId,
      level: data.level,
      parentKeyId: data.parentKeyId ?? null,
      createdBy: data.createdBy,
      name: data.name,
      keyHash: data.keyHash,
      keyPrefix: data.keyPrefix,
      keySuffix: data.keySuffix ?? null,
      scopes: data.scopes,
      permissions: data.permissions,
      expiresAt: data.expiresAt ?? null,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date().toISOString(),
      source: data.oauth ? 'oauth' : 'key',
      oauthClientId: data.oauth?.clientId ?? null,
      oauthSessionId: data.oauth?.sessionId ?? null,
    }

    if (data.level === 'organization') {
      await this.db.insert(this.table).values(row)
      return row
    }

    // The "creator opens every scope" check rides in the key's own INSERT,
    // and the scope rows are written only if the key was: nothing lost
    // between a check and a write can mint a key.
    const scope = data.level === 'project' ? this.projectScope(data) : this.workspaceScope(data)
    if (!scope) return null
    const p = this.t.projects
    const k = aliasedTable(this.table, 'akm')
    const minted = sql`exists (select 1 from ${aliasedFrom(k)} where ${k.id} = ${data.id})`
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx
        .insert(this.table)
        .select(
          tx
            .select(boundFields(this.table, { ...row }))
            .from(p)
            .where(and(eq(p.id, scope.anchorProjectId), scope.allOpen)),
        )
        .returning({ id: this.table.id }),
      scope.rows(tx, minted),
    ])
    return (results[0]?.length ?? 0) > 0 ? row : null
  }

  /** A project key's scope: "its creator opens every project, all in the organization", and the rows. */
  private projectScope(data: Extract<CreateApiKeyData, { level: 'project' }>): KeyScope | null {
    const ids = [...new Set(data.projectIds)]
    if (ids.length === 0) return null
    const p = aliasedTable(this.t.projects, 'akp')
    const open = this.roles
      ? this.roles.projectVisible(data.createdBy, {
          organizationId: p.organizationId,
          projectId: p.id,
        })
      : undefined
    const listed = sql`${p.id} in ${idList(this.dialect, ids)}`
    const a = this.t.apiKeyProjects
    return {
      anchorProjectId: ids[0]!,
      allOpen: sql`(select count(*) from ${aliasedFrom(p)} where ${and(listed, eq(p.organizationId, data.organizationId), open)}) = ${ids.length}`,
      rows: (tx, minted) =>
        tx
          .insert(a)
          .select(
            tx
              .select({ keyId: sql`${data.id}`, projectId: p.id, revokedAt: sql`null` })
              .from(p)
              .where(and(listed, minted)),
          )
          .returning({ keyId: a.keyId }),
    }
  }

  /** A workspace key's scope: "its creator has a role in every workspace, all in the project", and the rows. */
  private workspaceScope(data: Extract<CreateApiKeyData, { level: 'workspace' }>): KeyScope | null {
    const ids = [...new Set(data.workspaceIds)]
    if (ids.length === 0 || !this.t.workspaces) return null
    const w = aliasedTable(this.t.workspaces, 'akw')
    const p = aliasedTable(this.t.projects, 'akp')
    const open = this.roles
      ? sql`${this.roles.workspaceRoleOf(data.createdBy, {
          organizationId: p.organizationId,
          projectId: p.id,
          workspaceId: w.id,
        })} is not null`
      : undefined
    const listed = sql`${w.id} in ${idList(this.dialect, ids)}`
    const a = this.t.apiKeyWorkspaces
    return {
      anchorProjectId: data.projectId,
      allOpen: sql`(select count(*) from ${aliasedFrom(w)} inner join ${aliasedFrom(p)} on ${p.id} = ${w.projectId} where ${and(listed, eq(w.projectId, data.projectId), eq(p.organizationId, data.organizationId), open)}) = ${ids.length}`,
      rows: (tx, minted) =>
        tx
          .insert(a)
          .select(
            tx
              .select({ keyId: sql`${data.id}`, workspaceId: w.id, revokedAt: sql`null` })
              .from(w)
              .where(and(listed, minted)),
          )
          .returning({ keyId: a.keyId }),
    }
  }

  /** The columns a key's record shows: what every list and answer selects, never the whole row. */
  private recordColumns(k: AnyTable) {
    return {
      id: k.id,
      level: k.level,
      name: k.name,
      keyPrefix: k.keyPrefix,
      keySuffix: k.keySuffix,
      permissions: k.permissions,
      expiresAt: k.expiresAt,
      lastUsedAt: k.lastUsedAt,
      revokedAt: k.revokedAt,
      createdAt: k.createdAt,
    }
  }

  /** A revoke's answer: the record, and the hash a cache of keys forgets it by. */
  private revokedColumns(k: AnyTable) {
    return {
      ...this.recordColumns(k),
      keyHash: k.keyHash,
      createdBy: k.createdBy,
      source: k.source,
    }
  }

  // ---- request-time auth --------------------------------------------------

  /**
   * Everything request-time auth needs in one read: the key, whether its
   * creator is still a member of its organization, whether the key that
   * minted it is still live, and the key's LIVE scope set (the project or
   * workspace ids it still reaches). The addressed place is matched against
   * that set by the scope middleware, which also resolves the creator's
   * standing on the place; a key with no member table reads as a member.
   */
  async getAuthByHash(keyHash: string): Promise<ApiKeyAuth | null> {
    // Keys only: an agent app's grant has a hash of a secret no one was shown,
    // and is reached only through its app's token.
    return this.getAuthWhere(and(eq(this.table.keyHash, keyHash), eq(this.table.source, 'key'))!)
  }

  /**
   * An OAuth grant as a key: only an `oauth` row, only for the client its
   * token was issued to.
   */
  async getAuthByOAuthGrant(id: string, clientId: string): Promise<ApiKeyAuth | null> {
    const k = this.table
    return this.getAuthWhere(
      and(eq(k.id, id), eq(k.source, 'oauth'), eq(k.oauthClientId, clientId))!,
    )
  }

  /**
   * The newest live grant a session approved in the last `withinMs`, and the
   * app it is for: the OAuth consent it is recorded under.
   */
  async findPendingOAuthGrant(
    sessionId: string,
    withinMs: number,
  ): Promise<PendingOAuthGrant | null> {
    const k = this.table
    const since = new Date(Date.now() - withinMs).toISOString()
    const rows = await this.db
      .select({ id: k.id, clientId: k.oauthClientId })
      .from(k)
      .where(
        and(
          eq(k.oauthSessionId, sessionId),
          eq(k.source, 'oauth'),
          isNull(k.revokedAt),
          gt(k.createdAt, since),
        ),
      )
      .orderBy(desc(k.createdAt))
      .limit(1)
    const row = rows[0]
    return row?.clientId ? { id: row.id, clientId: row.clientId } : null
  }

  /**
   * Whether `userId`'s grant may have a token now: live, not expired, and its
   * maker still in its organization. Asked at every token, refreshes
   * included, so a revoked grant's app can't keep refreshing. A live grant
   * stops waiting for its first token: no later authorization finds it pending.
   */
  async claimLiveOAuthGrant(id: string, userId: string): Promise<boolean> {
    const k = this.table
    const m = this.t.member
    const rows = await this.db
      .update(k)
      .set({ oauthSessionId: null })
      .where(
        and(
          eq(k.id, id),
          eq(k.source, 'oauth'),
          eq(k.createdBy, userId),
          isNull(k.revokedAt),
          or(isNull(k.expiresAt), gt(k.expiresAt, new Date().toISOString())),
          m
            ? sql`exists (select 1 from ${m} where ${m.userId} = ${k.createdBy} and ${m.organizationId} = ${k.organizationId})`
            : undefined,
        ),
      )
      .returning({ id: k.id })
    return rows.length > 0
  }

  /**
   * The places a key reaches, by name: the projects and workspaces among
   * `projectIds` / `workspaceIds` (the key's own live scope, already held to
   * its creator's access) that belong to `organizationId`. One statement.
   */
  async keyPlaces(
    organizationId: string,
    projectIds: string[],
    workspaceIds: string[],
  ): Promise<KeyPlace[]> {
    const p = this.t.projects
    const w = this.t.workspaces
    const wp = aliasedTable(this.t.projects, 'kpp')
    const projects = this.db
      .select({
        kind: sql<'project' | 'workspace'>`'project'`.as('kind'),
        id: p.id,
        name: p.name,
        slug: p.slug,
        projectId: sql<string | null>`${p.id}`.as('project_id'),
      })
      .from(p)
      .where(
        and(eq(p.organizationId, organizationId), inArray(p.id, idList(this.dialect, projectIds))),
      )
    if (!w || workspaceIds.length === 0) return projects
    return projects.unionAll(
      this.db
        .select({
          kind: sql<'project' | 'workspace'>`'workspace'`.as('kind'),
          id: w.id,
          name: w.name,
          slug: w.slug,
          projectId: w.projectId,
        })
        .from(w)
        .innerJoin(wp, eq(wp.id, w.projectId))
        .where(
          and(
            eq(wp.organizationId, organizationId),
            inArray(w.id, idList(this.dialect, workspaceIds)),
          ),
        ),
    )
  }

  /**
   * A key's organization, then the projects and workspaces among `projectIds`
   * / `workspaceIds` that belong to it, each with the slugs a path is made
   * of. One statement; a scope id from another organization gives no row.
   */
  async keyReach(
    organizationId: string,
    projectIds: string[],
    workspaceIds: string[],
  ): Promise<KeyReachRow[]> {
    const o = this.t.organization
    const p = this.t.projects
    const w = this.t.workspaces
    const wp = aliasedTable(this.t.projects, 'krp')
    const organization = (o: AnyTable) =>
      this.db
        .select({
          kind: sql<KeyReachRow['kind']>`'organization'`.as('kind'),
          id: o.id,
          name: o.name,
          slug: sql<string>`${o.slug}`.as('slug'),
          projectId: sql<string | null>`null`.as('project_id'),
          projectSlug: sql<string | null>`null`.as('project_slug'),
        })
        .from(o)
        .where(eq(o.id, organizationId))
    const projects = this.db
      .select({
        kind: sql<KeyReachRow['kind']>`'project'`.as('kind'),
        id: p.id,
        name: p.name,
        slug: p.slug,
        projectId: sql<string | null>`${p.id}`.as('project_id'),
        projectSlug: sql<string | null>`${p.slug}`.as('project_slug'),
      })
      .from(p)
      .where(
        and(eq(p.organizationId, organizationId), inArray(p.id, idList(this.dialect, projectIds))),
      )
    const upper = o ? organization(o).unionAll(projects) : projects
    if (!w || workspaceIds.length === 0) return upper
    return upper.unionAll(
      this.db
        .select({
          kind: sql<KeyReachRow['kind']>`'workspace'`.as('kind'),
          id: w.id,
          name: w.name,
          slug: w.slug,
          projectId: sql<string | null>`${w.projectId}`.as('project_id'),
          projectSlug: sql<string | null>`${wp.slug}`.as('project_slug'),
        })
        .from(w)
        .innerJoin(wp, eq(wp.id, w.projectId))
        .where(
          and(
            eq(wp.organizationId, organizationId),
            inArray(w.id, idList(this.dialect, workspaceIds)),
          ),
        ),
    )
  }

  /** The newest live grant `userId` gave this client in the organization, or null. */
  async liveOAuthGrant(
    userId: string,
    clientId: string,
    organizationId: string,
  ): Promise<LiveOAuthGrant | null> {
    const k = this.table
    const kp = aliasedTable(this.t.apiKeyProjects, 'lgkp')
    const kw = aliasedTable(this.t.apiKeyWorkspaces, 'lgkw')
    const p = aliasedTable(this.t.projects, 'lgp')
    const w = aliasedTable(this.t.workspaces!, 'lgw')
    const projectOf = (column: SQL | AnyColumn) =>
      sql`(select ${column} from ${aliasedFrom(kp)} inner join ${aliasedFrom(p)} on ${p.id} = ${kp.projectId} where ${kp.keyId} = ${k.id} and ${kp.revokedAt} is null limit 1)`
    const workspaceOf = (column: SQL | AnyColumn) =>
      sql`(select ${column} from ${aliasedFrom(kw)} inner join ${aliasedFrom(w)} on ${w.id} = ${kw.workspaceId} where ${kw.keyId} = ${k.id} and ${kw.revokedAt} is null limit 1)`
    const projects = sql<unknown>`(select ${jsonArrayOf(this.dialect, { id: p.id, name: p.name }, sql`${p.name}, ${p.id}`)} from ${aliasedFrom(kp)} inner join ${aliasedFrom(p)} on ${p.id} = ${kp.projectId} where ${kp.keyId} = ${k.id} and ${kp.revokedAt} is null)`
    const rows = await this.db
      .select({
        level: k.level,
        permissions: k.permissions,
        expiresAt: k.expiresAt,
        projects: sql<unknown>`case ${k.level} when 'project' then ${projects} else null end`,
        placeId: sql<
          string | null
        >`case ${k.level} when 'project' then ${projectOf(p.id)} when 'workspace' then ${workspaceOf(w.id)} else null end`,
        placeName: sql<
          string | null
        >`case ${k.level} when 'project' then ${projectOf(p.name)} when 'workspace' then ${workspaceOf(w.name)} else null end`,
      })
      .from(k)
      .where(
        and(
          eq(k.createdBy, userId),
          eq(k.organizationId, organizationId),
          eq(k.source, 'oauth'),
          eq(k.oauthClientId, clientId),
          isNull(k.revokedAt),
          or(isNull(k.expiresAt), gt(k.expiresAt, new Date().toISOString())),
        ),
      )
      .orderBy(desc(k.createdAt))
      .limit(1)
    const row = rows[0]
    return row
      ? { ...row, projects: readJsonArray<{ id: string; name: string }>(row.projects) }
      : null
  }

  /**
   * Revokes the other live grants `userId` gave this client in the kept
   * grant's organization, older than it: approving again replaces what the app
   * had there. Two approvals at once leave the newer one standing.
   */
  async revokeOtherOAuthGrants(
    userId: string,
    clientId: string,
    keepId: string,
  ): Promise<(RevokedApiKey & { organizationId: string })[]> {
    const k = this.table
    const keep = aliasedTable(k, 'kept_grant')
    const keptOrg = sql`(select ${keep.organizationId} from ${aliasedFrom(keep)} where ${keep.id} = ${keepId})`
    const keptAt = sql`(select ${keep.createdAt} from ${aliasedFrom(keep)} where ${keep.id} = ${keepId})`
    return this.db
      .update(k)
      .set({ revokedAt: new Date().toISOString() })
      .where(
        and(
          eq(k.createdBy, userId),
          eq(k.source, 'oauth'),
          eq(k.oauthClientId, clientId),
          isNull(k.revokedAt),
          ne(k.id, keepId),
          eq(k.organizationId, keptOrg),
          lt(k.createdAt, keptAt),
        ),
      )
      .returning({ ...this.revokedColumns(k), organizationId: k.organizationId })
  }

  private async getAuthWhere(match: SQL): Promise<ApiKeyAuth | null> {
    const k = this.table
    const m = this.t.member
    const parent = aliasedTable(k, 'parent_key')

    let query = this.db
      .select({
        // What a request is judged by. The hash is the caller's own; the rest of the row is not read.
        key: {
          id: k.id,
          name: k.name,
          keyPrefix: k.keyPrefix,
          keySuffix: k.keySuffix,
          level: k.level,
          permissions: k.permissions,
          expiresAt: k.expiresAt,
          lastUsedAt: k.lastUsedAt,
          organizationId: k.organizationId,
          createdBy: k.createdBy,
          parentKeyId: k.parentKeyId,
          source: k.source,
        },
        parentId: parent.id,
        parentRevokedAt: parent.revokedAt,
        parentExpiresAt: parent.expiresAt,
        projectScopes: this.liveProjectIdsJson(k.id, k.createdBy),
        workspaceScopes: this.liveWorkspaceIdsJson(k.id, k.createdBy),
        keyProjectId: this.workspaceKeyProjectId(k.id, k.createdBy),
        ...(m ? { memberId: m.id, memberRole: m.role } : {}),
      })
      .from(k)
      .leftJoin(parent, eq(k.parentKeyId, parent.id))
    if (m) {
      query = query.leftJoin(
        m,
        and(eq(m.userId, k.createdBy), eq(m.organizationId, k.organizationId)),
      )
    }
    const rows = await query.where(and(match, isNull(k.revokedAt))).limit(1)

    const row = rows[0]
    if (!row) return null
    const parentLive =
      row.key.parentKeyId == null ||
      (row.parentId != null &&
        row.parentRevokedAt == null &&
        (row.parentExpiresAt == null || Date.parse(row.parentExpiresAt) > Date.now()))
    return {
      ...row.key,
      createdByIsMember: m ? row.memberId != null : true,
      createdByRole: m ? (row.memberRole ?? null) : null,
      parentKeyLive: parentLive,
      projectScopes: readJsonArray<string>(row.projectScopes),
      workspaceScopes: readJsonArray<string>(row.workspaceScopes),
      keyProjectId: (row.keyProjectId as string | null) ?? null,
    }
  }

  // ---- listing ------------------------------------------------------------

  private listedSelect(restrict?: ScopeRestriction, isOwn?: SQL) {
    const k = this.table
    const u = this.t.user ? aliasedTable(this.t.user, 'creator') : null
    return {
      key: this.recordColumns(k),
      createdByName: u ? u.name : sql<string | null>`null`,
      // fieldOf: without the creator join the statement is single-table, and
      // drizzle would leave `k.id` bare inside these subqueries.
      projectScopes: fieldOf(this.projectScopeSetJson(k.id, restrict?.projectId)),
      workspaceScopes: fieldOf(this.workspaceScopeSetJson(k.id, restrict?.workspaceId)),
      ...(isOwn && {
        own: fieldOf(sql<number>`case when ${isOwn} then 1 else 0 end`.mapWith(Number)),
      }),
    }
  }

  private listedFrom(restrict?: ScopeRestriction, isOwn?: SQL) {
    const k = this.table
    const u = this.t.user ? aliasedTable(this.t.user, 'creator') : null
    let q = this.db.select(this.listedSelect(restrict, isOwn)).from(k)
    if (u) q = q.leftJoin(u, eq(u.id, k.createdBy))
    return q
  }

  private toProjects(raw: unknown): ApiKeyProjectScope[] {
    return readJsonArray<ProjectScopeRow>(raw).map((r) => ({
      projectId: r.projectId,
      projectName: r.projectName ?? null,
      projectSlug: r.projectSlug ?? null,
      revokedAt: r.revokedAt ?? null,
    }))
  }

  private toWorkspaces(raw: unknown): ApiKeyWorkspaceScope[] {
    return readJsonArray<WorkspaceScopeRow>(raw).map((r) => ({
      workspace: { id: r.id, slug: r.slug, name: r.name, colour: r.colour } as WorkspaceChip,
      revokedAt: r.revokedAt ?? null,
    }))
  }

  private item = (row: ListedRow): ApiKeyListItem => ({
    ...row.key,
    createdByName: row.createdByName ?? null,
    projects: this.toProjects(row.projectScopes),
    workspaces: this.toWorkspaces(row.workspaceScopes),
  })

  private cursorCondition(pagination?: PaginationParams): SQL | undefined {
    if (!pagination?.cursor) return undefined
    const k = this.table
    const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
    return or(lt(k.createdAt, timestamp), and(eq(k.createdAt, timestamp), lt(k.id, cursorId)))!
  }

  /**
   * The keys that LIVE at the organization: its organization-level keys and
   * its multi-project keys (home moves up at a set of >1). Project and
   * workspace keys of a set of one are listed at their own place. Revoked
   * keys are history, not something a list pages through.
   */
  async listByOrganization(
    organizationId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ApiKeyListItem>> {
    const k = this.table
    const limit = clampLimit(pagination?.limit)
    const rows: ListedRow[] = await this.listedFrom()
      .where(
        and(
          eq(k.organizationId, organizationId),
          isNull(k.revokedAt),
          this.keys.homedAtOrganization(k),
          this.cursorCondition(pagination),
        ),
      )
      .orderBy(desc(k.createdAt), desc(k.id))
      .limit(limit + 1)
    return paginateResults(rows.map(this.item), limit, (r) => r.createdAt)
  }

  /**
   * A project's keys page: its OWN keys — the single-project keys whose one
   * project is this one, and the multi-workspace keys of this project (both
   * live here) — and the keys REACHING it from elsewhere: multi-project keys
   * with a live slice here, which the project may revoke. Organization keys
   * live at the org and are shown there, not here. With a viewer, a project
   * they cannot open lists nothing. Unless `fullReach` (the viewer is an
   * organization admin), a reaching bundle discloses only its slice here — not
   * the sibling projects it also reaches.
   */
  async listByProject(
    organizationId: string,
    projectId: string,
    visibleTo?: string,
    fullReach = false,
    now: string = new Date().toISOString(),
  ): Promise<ApiKeyScopedRows> {
    const k = this.table
    // Fold the viewer's visibility into the one statement: a project they
    // cannot open lists nothing, without a second round trip.
    let visible: SQL | undefined
    if (visibleTo !== undefined && this.roles) {
      const vp = aliasedTable(this.t.projects, 'vpl')
      visible = sql`exists (select 1 from ${aliasedFrom(vp)} where ${vp.id} = ${projectId} and ${vp.organizationId} = ${organizationId} and ${this.roles.projectVisible(visibleTo, { organizationId: vp.organizationId, projectId: vp.id })})`
    }
    const unexpired = or(isNull(k.expiresAt), gt(k.expiresAt, now))

    // Own = single-project keys for this project, plus multi-workspace keys
    // of this project (their home is the project, >1 workspaces).
    const isOwn = this.keys.homedAtProject(k, projectId)
    // Reaching = multi-project keys with a live slice here (the project may
    // revoke that slice). Organization keys live at the org, shown there. An
    // expired bundle no longer reaches anything, as on the workspace page.
    const isReaching = and(this.keys.reachingProject(k, projectId), unexpired)
    // A non-admin consumer sees only this project's slice of a reaching bundle.
    const restrict = fullReach ? undefined : { projectId }
    const rows: ListedRow[] = await this.listedFrom(restrict, isOwn)
      .where(
        and(
          eq(k.organizationId, organizationId),
          isNull(k.revokedAt),
          or(isOwn, isReaching),
          visible,
        ),
      )
      .orderBy(desc(k.createdAt), desc(k.id))
    // Own = this project's single-project keys and its workspace keys; reaching
    // = the multi-project bundles: which, the statement says of each row.
    return this.split(rows)
  }

  /** The listed rows as the page's two lists, by the flag their statement set. */
  private split(rows: ListedRow[]): ApiKeyScopedRows {
    const scoped: ApiKeyScopedRows = { own: [], reaching: [] }
    for (const row of rows) (row.own ? scoped.own : scoped.reaching).push(this.item(row))
    return scoped
  }

  /**
   * How many live keys reach each workspace of the project — the "Workspace
   * keys" card, matching the workspace page's own list: a workspace-level key
   * with a live slice there, for the workspaces the viewer can open, oldest
   * first, without the empty ones.
   */
  async countByWorkspace(projectId: string, viewerId: string): Promise<WorkspaceKeyCount[]> {
    const w = aliasedTable(this.t.workspaces, 'cw')
    const p = aliasedTable(this.t.projects, 'cp')
    const akw = aliasedTable(this.t.apiKeyWorkspaces, 'ckw')
    const k = aliasedTable(this.table, 'ck')
    const rows: { id: string; slug: string; name: string; colour: string; count: number }[] =
      await this.db
        .select({
          id: w.id,
          slug: w.slug,
          name: w.name,
          colour: w.colour,
          count: sql<number>`count(${k.id})`.mapWith(Number),
        })
        .from(w)
        .innerJoin(p, eq(p.id, w.projectId))
        .innerJoin(akw, and(eq(akw.workspaceId, w.id), isNull(akw.revokedAt)))
        .innerJoin(k, and(eq(k.id, akw.keyId), isNull(k.revokedAt)))
        .where(
          and(
            eq(w.projectId, projectId),
            this.roles
              ? sql`${this.roles.workspaceRoleOf(viewerId, { organizationId: p.organizationId, projectId: p.id, workspaceId: w.id })} is not null`
              : undefined,
          ),
        )
        .groupBy(w.id, w.slug, w.name, w.colour, w.createdAt)
        .orderBy(w.createdAt, w.id)
    return rows.map((row) => ({
      workspace: { id: row.id, slug: row.slug, name: row.name, colour: row.colour },
      count: row.count,
    }))
  }

  /**
   * A workspace's keys page: its OWN keys — workspace-level keys whose single
   * workspace is this one — and the keys REACHING it: multi-workspace keys
   * with a live slice here (the workspace may revoke it), and the project keys
   * that reach its project (read-only, revoked at the project). Organization
   * keys live at the org, shown there. Expired reaching keys are left out.
   * Unless `fullReach` (the viewer is an organization admin), a reaching bundle
   * discloses only its slice here — not the sibling workspaces (or, for a
   * project key, the sibling projects) it also reaches.
   */
  async listByWorkspace(
    workspaceId: string,
    now: string,
    fullReach = false,
  ): Promise<ApiKeyScopedRows> {
    const k = this.table
    const own = aliasedTable(this.t.workspaces, 'own_ws')
    const projectOf = sql`(select ${own.projectId} from ${aliasedFrom(own)} where ${own.id} = ${workspaceId})`
    const unexpired = or(isNull(k.expiresAt), gt(k.expiresAt, now))

    const isOwn = this.keys.homedAtWorkspace(k, workspaceId)
    const reachesAsWorkspace = and(this.keys.sharedWithWorkspace(k, workspaceId), unexpired)
    // Reaching = multi-workspace keys with a live slice here, and the project
    // keys that reach its project (read-only). Organization keys live at the
    // org and are shown there, not on every workspace page.
    const reachesAsProject = and(this.keys.worksInProject(k, projectOf), unexpired)

    // A non-admin consumer sees only this workspace's slice of a reaching
    // workspace bundle, and only this project's slice of a reaching project key.
    const restrict = fullReach ? undefined : { projectId: projectOf, workspaceId }
    const rows: ListedRow[] = await this.listedFrom(restrict, isOwn)
      .where(
        and(
          isNull(k.revokedAt),
          // Reached through their scope rows here, not by passing over every key there is.
          this.keys.scopedTo(k, { workspaceId, projectId: projectOf }),
          or(isOwn, reachesAsWorkspace, reachesAsProject),
        ),
      )
      .orderBy(desc(k.createdAt), desc(k.id))
    // Own = this workspace's sole-workspace keys; reaching = the multi-workspace
    // bundles and the inherited project keys: which, the statement says of each row.
    return this.split(rows)
  }

  async updateLastUsed(id: string, lastUsedAt: string, unlessSince: string): Promise<void> {
    const k = this.table
    // The window is judged here too: requests that read the same old time write once between them.
    await this.db
      .update(k)
      .set({ lastUsedAt })
      .where(and(eq(k.id, id), or(isNull(k.lastUsedAt), lt(k.lastUsedAt, unlessSince))))
  }

  // ---- revoke -------------------------------------------------------------

  /**
   * The whole-key kill-switch: the owner revokes every scope at once, only
   * from the key's home. An organization target kills the org's own keys and
   * its multi-project keys; a project target kills a project's sole-project
   * keys; a workspace target kills a workspace's sole-workspace keys. So a
   * project admin cannot kill a key homed at the organization. Null when no
   * such live key.
   */
  async revoke(id: string, target: ApiKeyTarget): Promise<RevokedApiKey | null> {
    const k = this.table
    const at =
      target.level === 'organization'
        ? and(eq(k.organizationId, target.organizationId), this.keys.homedAtOrganization(k))
        : target.level === 'project'
          ? this.keys.homedAtProject(k, target.projectId)
          : this.keys.homedAtWorkspace(k, target.workspaceId)
    const rows = await this.db
      .update(k)
      .set({ revokedAt: new Date().toISOString() })
      .where(and(eq(k.id, id), isNull(k.revokedAt), at))
      .returning(this.revokedColumns(k))
    return rows[0] ?? null
  }

  /**
   * One consumer revoking its own slice of a shared key: stamp that one scope
   * row, and if it was the key's last live scope, stamp the key dead too —
   * both as one unit, which also answers the key as it stands: nothing is
   * read after it. Null when the key had no live slice for that place.
   * Authorization (the caller manages that place) is the route's business.
   */
  async revokeScope(target: ApiKeyScopeTarget): Promise<RevokedApiKey | null> {
    const now = new Date().toISOString()
    const k = this.table
    const scopeTable = target.level === 'project' ? this.t.apiKeyProjects : this.t.apiKeyWorkspaces
    const placeCol = target.level === 'project' ? scopeTable.projectId : scopeTable.workspaceId
    const placeId = target.level === 'project' ? target.projectId : target.workspaceId
    const live =
      target.level === 'project'
        ? sql`exists (select 1 from ${aliasedFrom(aliasedTable(this.t.apiKeyProjects, 'rl'))} where ${sql`rl.key_id`} = ${k.id} and ${sql`rl.revoked_at`} is null)`
        : sql`exists (select 1 from ${aliasedFrom(aliasedTable(this.t.apiKeyWorkspaces, 'rl'))} where ${sql`rl.key_id`} = ${k.id} and ${sql`rl.revoked_at`} is null)`

    // The slice this call stamped: the key's statement runs only behind it.
    const stamped = aliasedTable(scopeTable, 'rs')
    const stampedPlace = target.level === 'project' ? stamped.projectId : stamped.workspaceId
    const sliceRevoked = sql`exists (select 1 from ${aliasedFrom(stamped)} where ${stamped.keyId} = ${k.id} and ${stampedPlace} = ${placeId} and ${stamped.revokedAt} = ${now})`
    const results = await atomicallyReturning<unknown>(this.db, (tx) => [
      tx
        .update(scopeTable)
        .set({ revokedAt: now })
        .where(
          and(
            eq(scopeTable.keyId, target.keyId),
            eq(placeCol, placeId),
            isNull(scopeTable.revokedAt),
          ),
        )
        .returning({ keyId: scopeTable.keyId }),
      // Dead only if that was its last live scope; either way the row answers the call.
      tx
        .update(k)
        .set({
          revokedAt: sql`case when ${k.revokedAt} is null and not ${live} then ${now} else ${k.revokedAt} end`,
        })
        .where(and(eq(k.id, target.keyId), sliceRevoked))
        .returning(this.revokedColumns(k)),
    ])
    const [sliceRows, keyRows] = results as [{ keyId: string }[], RevokedApiKey[]]
    if (!sliceRows || sliceRows.length === 0) return null
    return keyRows?.[0] ?? null
  }
}
