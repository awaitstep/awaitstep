import { aliasedTable, and, desc, eq, exists, gt, isNull, or, sql, type SQL } from 'drizzle-orm'
import type {
  ConnectedAppPlace,
  ConnectedAppRevoked,
  ConnectedAppRow,
} from '../connected-app-types.js'
import { aliasedFrom, fieldOf, jsonArrayOf, readJsonArray, type Dialect } from './json-array.js'
import { keyHomePlace, updatedKey } from './key-home.js'
import type { RoleFields } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

interface Tables {
  apiKeys: AnyTable
  apiKeyProjects: AnyTable
  apiKeyWorkspaces: AnyTable
  projects: AnyTable
  workspaces: AnyTable
  member: AnyTable
  organization: AnyTable
  /** Absent from a schema with app tables only: the grant's own name stands in. */
  oauthClient?: AnyTable
}

type Read = Omit<ConnectedAppRow, 'places' | 'redirectUris'> & {
  places: unknown
  redirectUris: unknown
}

/** Each person's agent apps: their own grants only, read and revoked in one statement each. */
export class ConnectedAppsAdapter {
  constructor(
    private db: AnyTable,
    private t: Tables,
    private dialect: Dialect,
    /** Absent from a schema with no per-place roles: every place reads as visible. */
    private roles?: RoleFields,
  ) {}

  async list(userId: string, now: string, keepExpiredMs: number): Promise<ConnectedAppRow[]> {
    const k = aliasedTable(this.t.apiKeys, 'cak')
    const o = aliasedTable(this.t.organization, 'cao')
    const client = this.t.oauthClient ? aliasedTable(this.t.oauthClient, 'cac') : null
    let query = this.db
      .select({
        id: k.id,
        appName: client ? sql<string>`coalesce(${client.name}, ${k.name})` : k.name,
        level: k.level,
        organizationName: o.name,
        places: fieldOf(this.places(k.id, userId)),
        permissions: k.permissions,
        createdAt: k.createdAt,
        expiresAt: k.expiresAt,
        lastUsedAt: k.lastUsedAt,
        redirectUris: client ? client.redirectUris : sql<null>`null`,
      })
      .from(k)
      .innerJoin(o, eq(o.id, k.organizationId))
    if (client) query = query.leftJoin(client, eq(client.clientId, k.oauthClientId))
    const rows: Read[] = await query
      .where(this.shown(k, k.organizationId, userId, now, keepExpiredMs))
      .orderBy(desc(k.createdAt), desc(k.id))
    return rows.map((row) => ({
      ...row,
      places: readJsonArray<ConnectedAppPlace>(row.places),
      // Postgres keeps the list as an array, SQLite as JSON text.
      redirectUris: readJsonArray<string>(row.redirectUris),
    }))
  }

  async revoke(
    userId: string,
    id: string | null,
    now: string,
    keepExpiredMs: number,
  ): Promise<ConnectedAppRevoked[]> {
    const k = this.t.apiKeys
    const ref = updatedKey(k)
    const home = keyHomePlace(this.t, ref, 'cah')
    return this.db
      .update(k)
      .set({ revokedAt: now })
      .where(
        and(
          this.shown(k, ref.organizationId, userId, now, keepExpiredMs),
          id === null ? undefined : eq(k.id, id),
        ),
      )
      .returning({
        id: k.id,
        organizationId: k.organizationId,
        projectId: home.projectId,
        workspaceId: home.workspaceId,
        name: k.name,
        keyHash: k.keyHash,
      })
  }

  /**
   * The grants the page lists, and the only ones it revokes: the person's own
   * unrevoked agent apps, live or ended in the last `keepExpiredMs`, in
   * organizations they still belong to. Someone who left can't use theirs (the
   * auth check refuses a non-member's grant), so they don't list as connected.
   * Whose they are is decided here, never by the caller.
   */
  private shown(
    k: AnyTable,
    keyOrg: SQL | AnyTable,
    userId: string,
    now: string,
    keepExpiredMs: number,
  ): SQL {
    const m = aliasedTable(this.t.member, 'cam')
    const since = new Date(Date.parse(now) - keepExpiredMs).toISOString()
    const member = this.db
      .select({ one: sql`1` })
      .from(m)
      .where(and(eq(m.organizationId, keyOrg), eq(m.userId, userId)))
    return and(
      eq(k.createdBy, userId),
      eq(k.source, 'oauth'),
      isNull(k.revokedAt),
      or(isNull(k.expiresAt), gt(k.expiresAt, since)),
      exists(member),
    )!
  }

  /**
   * The live projects and workspaces a grant reaches, named only where the
   * person can still open them: a removal leaves the grant's scope rows, and
   * a place's later name is not theirs to learn.
   */
  private places(keyId: SQL | unknown, userId: string): SQL<string> {
    const kp = aliasedTable(this.t.apiKeyProjects, 'capk')
    const p = aliasedTable(this.t.projects, 'capp')
    const kw = aliasedTable(this.t.apiKeyWorkspaces, 'cawk')
    const w = aliasedTable(this.t.workspaces, 'caww')
    const wp = aliasedTable(this.t.projects, 'cawp')
    const seesProject = this.roles
      ? this.roles.projectVisible(userId, { organizationId: p.organizationId, projectId: p.id })
      : sql`1 = 1`
    const seesWorkspace = this.roles
      ? sql`${this.roles.workspaceRoleOf(userId, { organizationId: wp.organizationId, projectId: wp.id, workspaceId: w.id })} is not null`
      : sql`1 = 1`
    const named = (seen: SQL, name: unknown) => sql`(case when ${seen} then ${name} else null end)`
    const projects = sql`select ${sql.raw(`'project'`)} as kind, ${named(seesProject, p.name)} as name, null as project_name from ${aliasedFrom(kp)} inner join ${aliasedFrom(p)} on ${p.id} = ${kp.projectId} where ${kp.keyId} = ${keyId} and ${kp.revokedAt} is null`
    const workspaces = sql`select ${sql.raw(`'workspace'`)} as kind, ${named(seesWorkspace, w.name)} as name, ${named(seesWorkspace, wp.name)} as project_name from ${aliasedFrom(kw)} inner join ${aliasedFrom(w)} on ${w.id} = ${kw.workspaceId} inner join ${aliasedFrom(wp)} on ${wp.id} = ${w.projectId} where ${kw.keyId} = ${keyId} and ${kw.revokedAt} is null`
    const all = sql`(${projects} union all ${workspaces}) cpl`
    return sql<string>`(select ${jsonArrayOf(
      this.dialect,
      { kind: sql`cpl.kind`, name: sql`cpl.name`, projectName: sql`cpl.project_name` },
      // Places it can no longer name go last, on every dialect.
      sql`(cpl.name is null), cpl.name`,
    )} from ${all})`
  }
}
