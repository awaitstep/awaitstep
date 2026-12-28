import { aliasedTable, and, desc, eq, gt, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import type { KeyListOf, KeyListPage, KeyListQuery, KeyListRow } from '../key-list-types.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import {
  aliasedFrom,
  fieldOf,
  jsonArrayOfValues,
  readJsonArray,
  type Dialect,
} from './json-array.js'
import { KeyFields, type ApiKeyTables } from './key-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** As many as the Reaches column shows before "+3". */
const FIRST_PLACES = 2

type Read = Omit<KeyListRow, 'reaches'> & {
  createdAt: string
  reachCount: number
  reachFirst: unknown
  total: number | null
  active: number | null
}

/** The access keys tables, a page at a time: one statement, with the columns a row draws. */
export class KeyListsAdapter {
  private keys: KeyFields

  constructor(
    private db: AnyTable,
    private t: ApiKeyTables & { workspaces: AnyTable; user: AnyTable },
    private dialect: Dialect,
  ) {
    this.keys = new KeyFields(t)
  }

  async list(of: KeyListOf, query: KeyListQuery): Promise<KeyListPage> {
    const k = aliasedTable(this.t.apiKeys, 'klk')
    const creator = aliasedTable(this.t.user, 'klu')
    const limit = clampLimit(query.limit)
    const cursor = query.cursor ? decodeCursor(query.cursor) : null
    const places = this.places(k, of, query.everyPlace)
    const counted = aliasedTable(this.t.apiKeys, 'klc')
    const count = (condition?: SQL) =>
      cursor
        ? sql<null>`null`
        : fieldOf(
            sql<number>`(select count(*) from ${aliasedFrom(counted)} where ${and(this.listed(counted, of, query.now), condition)})`.mapWith(
              Number,
            ),
          )
    const rows: Read[] = await this.db
      .select({
        id: k.id,
        level: k.level,
        name: k.name,
        source: k.source,
        keyPrefix: k.keyPrefix,
        // Read only for someone who manages keys there.
        keySuffix: query.withSuffix ? k.keySuffix : sql<null>`null`,
        permissions: k.permissions,
        expiresAt: k.expiresAt,
        lastUsedAt: k.lastUsedAt,
        createdAt: k.createdAt,
        createdByName: creator.name,
        mine: sql<boolean>`case when ${k.createdBy} = ${query.viewerId} then 1 else 0 end`.mapWith(
          Boolean,
        ),
        reachCount: fieldOf(sql<number>`(select count(*) from (${places}) kln)`.mapWith(Number)),
        reachFirst: fieldOf(
          sql`(select ${jsonArrayOfValues(this.dialect, sql`klf.name`, sql`klf.name`)} from (${places} order by name limit ${sql.raw(String(FIRST_PLACES))}) klf)`,
        ),
        total: count(),
        active: count(this.unexpired(counted, query.now)),
      })
      .from(k)
      .leftJoin(creator, eq(creator.id, k.createdBy))
      .where(
        and(
          this.listed(k, of, query.now),
          cursor
            ? or(
                lt(k.createdAt, cursor.timestamp),
                and(eq(k.createdAt, cursor.timestamp), lt(k.id, cursor.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(k.createdAt), desc(k.id))
      .limit(limit + 1)
    const { data, nextCursor } = paginateResults(rows, limit, (row) => row.createdAt)
    return {
      nextCursor,
      counts: cursor ? null : { total: rows[0]?.total ?? 0, active: rows[0]?.active ?? 0 },
      data: data.map(
        ({ createdAt: _, total: _total, active: _active, reachCount, reachFirst, ...row }) => ({
          ...row,
          reaches: { count: reachCount, first: readJsonArray<string>(reachFirst) },
        }),
      ),
    }
  }

  /** The list's keys. One that only reaches the place stops being listed there once it expires. */
  private listed(k: AnyTable, of: KeyListOf, now: string): SQL {
    const where = (condition: SQL) => and(isNull(k.revokedAt), condition)!
    const reaching = (condition: SQL) => where(and(condition, this.unexpired(k, now))!)
    switch (of.list) {
      case 'organization':
        return where(
          and(eq(k.organizationId, of.organizationId), this.keys.homedAtOrganization(k))!,
        )
      // Each place's keys are reached through their scope rows there (`scopedTo`).
      case 'project': {
        const here = { projectId: of.projectId, workspacesOfProjectId: of.projectId }
        return where(and(this.keys.scopedTo(k, here), this.keys.homedAtProject(k, of.projectId))!)
      }
      case 'reaching-project': {
        const here = { projectId: of.projectId }
        return reaching(
          and(this.keys.scopedTo(k, here), this.keys.reachingProject(k, of.projectId))!,
        )
      }
      case 'workspace': {
        const here = { workspaceId: of.workspaceId }
        return where(
          and(this.keys.scopedTo(k, here), this.keys.homedAtWorkspace(k, of.workspaceId))!,
        )
      }
      case 'shared-with-workspace': {
        const here = { workspaceId: of.workspaceId }
        return reaching(
          and(this.keys.scopedTo(k, here), this.keys.sharedWithWorkspace(k, of.workspaceId))!,
        )
      }
      case 'workspace-project': {
        const projectId = this.projectOf(of.workspaceId)
        return reaching(
          and(this.keys.scopedTo(k, { projectId }), this.keys.worksInProject(k, projectId))!,
        )
      }
    }
  }

  private unexpired(k: AnyTable, now: string): SQL {
    return or(isNull(k.expiresAt), gt(k.expiresAt, now))!
  }

  private projectOf(workspaceId: string): SQL {
    const w = aliasedTable(this.t.workspaces, 'klw')
    return sql`(select ${w.projectId} from ${aliasedFrom(w)} where ${w.id} = ${workspaceId})`
  }

  /** The names of the live places a key reaches. */
  private places(k: AnyTable, of: KeyListOf, everyPlace: boolean): SQL {
    const kp = aliasedTable(this.t.apiKeyProjects, 'klp')
    const kw = aliasedTable(this.t.apiKeyWorkspaces, 'kls')
    const p = aliasedTable(this.t.projects, 'klpn')
    const w = aliasedTable(this.t.workspaces, 'klwn')
    const only = everyPlace ? null : this.onlyPlace(of)
    const onlyProject = only?.projectId ? sql` and ${kp.projectId} = ${only.projectId}` : sql``
    const onlyWorkspace = only?.workspaceId
      ? sql` and ${kw.workspaceId} = ${only.workspaceId}`
      : sql``
    return sql`select ${p.name} as name from ${aliasedFrom(kp)} inner join ${aliasedFrom(p)} on ${p.id} = ${kp.projectId} where ${kp.keyId} = ${k.id} and ${kp.revokedAt} is null${onlyProject} union all select ${w.name} as name from ${aliasedFrom(kw)} inner join ${aliasedFrom(w)} on ${w.id} = ${kw.workspaceId} where ${kw.keyId} = ${k.id} and ${kw.revokedAt} is null${onlyWorkspace}`
  }

  /** A key lists its other places only where it lives. */
  private onlyPlace(of: KeyListOf): { projectId?: unknown; workspaceId?: unknown } | null {
    switch (of.list) {
      case 'reaching-project':
        return { projectId: of.projectId }
      case 'shared-with-workspace':
        return { workspaceId: of.workspaceId }
      case 'workspace-project':
        return { projectId: this.projectOf(of.workspaceId) }
      default:
        return null
    }
  }
}
