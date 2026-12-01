import { aliasedTable, and, eq, isNotNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import { clampLimit, decodeCursor, paginateResults, type PaginationParams } from '../pagination.js'
import type {
  MoveItemRow,
  MoveItemsPage,
  MoveTargetsRow,
  NewWorkspaceRow,
  ProjectGeneralRow,
  ProjectWelcomeRow,
  WorkspaceGeneralRow,
  WorkspaceItemFilter,
  WorkspaceItemRow,
  WorkspaceItemsPage,
  WorkspaceMembersRow,
  WorkspaceWelcomeRow,
} from '../place-page-types.js'
import type { WorkspacePersonRow } from '../types.js'
import {
  aliasedFrom,
  fieldOf,
  isoText,
  jsonArrayOf,
  jsonArrayOfValues,
  jsonBool,
  jsonObjectOf,
  nestedJson,
  readJsonArray,
  readJsonObject,
  type Dialect,
} from './json-array.js'
import {
  FAILED_RUN_STATUSES,
  OverviewFields,
  TERMINAL_RUN_STATUSES,
  type OverviewTables,
} from './overview-fields.js'
import { readPeople } from './people.js'
import { SetupFields, type SetupTables } from './setup-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export type PlacePageTables = OverviewTables & SetupTables

const listOf = (statuses: readonly string[]) => sql.raw(statuses.map((s) => `'${s}'`).join(', '))
const FAILED = listOf(FAILED_RUN_STATUSES)
const FINISHED = listOf(TERMINAL_RUN_STATUSES)

// As many as each card draws.
const FIRST_ADMINS = 5
const FIRST_SHARED = 12
const RECENT_RUNS = 10

/**
 * What a project's and a workspace's own pages read: one statement each, with
 * only the columns that section draws. The caller has checked who may open
 * the place; `viewerId` cuts a project's numbers to the workspaces they can open.
 */
export class PlacePagesAdapter {
  private fields: OverviewFields
  private setup: SetupFields

  constructor(
    private db: AnyTable,
    private t: PlacePageTables,
    private dialect: Dialect,
  ) {
    this.fields = new OverviewFields(t, dialect)
    this.setup = new SetupFields(t, dialect)
  }

  async projectGeneral(projectId: string, viewerId: string): Promise<ProjectGeneralRow | null> {
    const p = aliasedTable(this.t.projects, 'pgp')
    const wf = aliasedTable(this.t.workflows, 'pgf')
    const w = aliasedTable(this.t.workspaces, 'pgw')
    const rows = await this.db
      .select({
        description: p.description,
        updatedAt: p.updatedAt,
        workspaces: fieldOf(
          this.count(
            sql`${aliasedFrom(w)} where ${w.projectId} = ${p.id} and ${this.opens(viewerId, p, w)}`,
          ),
        ),
        workflows: fieldOf(
          this.count(
            sql`${aliasedFrom(wf)} inner join ${aliasedFrom(w)} on ${w.id} = ${wf.workspaceId} where ${w.projectId} = ${p.id} and ${wf.kind} = 'workflow' and ${this.opens(viewerId, p, w)}`,
          ),
        ),
      })
      .from(p)
      .where(eq(p.id, projectId))
      .limit(1)
    return rows[0] ?? null
  }

  /** The workspaces that go with the project, oldest first. */
  async projectRemoval(projectId: string, viewerId: string): Promise<string[]> {
    const p = aliasedTable(this.t.projects, 'prp')
    const w = aliasedTable(this.t.workspaces, 'prw')
    const rows: { name: string }[] = await this.db
      .select({ name: w.name })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(and(eq(w.projectId, projectId), this.opens(viewerId, p, w)))
      .orderBy(w.createdAt, w.id)
    return rows.map((row) => row.name)
  }

  async projectWelcome(
    projectId: string,
    viewerId: string,
    now: string,
  ): Promise<ProjectWelcomeRow | null> {
    const p = aliasedTable(this.t.projects, 'pwp')
    const rows = await this.db
      .select({
        createdAt: p.createdAt,
        cloudflareConnected: this.flag(this.setup.cloudflareConnected(p, now)),
        orgVariables: fieldOf(this.setup.orgVariables(p)),
        projectVariables: fieldOf(this.setup.projectVariables(p)),
        hasTeammates: this.flag(
          this.fields.hasOtherPeople(p.id, { userId: viewerId, organizationId: p.organizationId }),
        ),
      })
      .from(p)
      .where(eq(p.id, projectId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      ...row,
      cloudflareConnected: row.cloudflareConnected === 1,
      hasTeammates: row.hasTeammates === 1,
    }
  }

  async newWorkspace(projectId: string, now: string): Promise<NewWorkspaceRow | null> {
    const p = aliasedTable(this.t.projects, 'pnp')
    const rows = await this.db
      .select({
        admins: fieldOf(this.fields.projectAdmins(p.id, p.organizationId, FIRST_ADMINS).count),
        projectKeys: fieldOf(this.setup.projectKeys(p, now)),
        variables: fieldOf(this.variables(p)),
      })
      .from(p)
      .where(eq(p.id, projectId))
      .limit(1)
    return rows[0] ?? null
  }

  async workspaceGeneral(workspaceId: string): Promise<WorkspaceGeneralRow | null> {
    const w = aliasedTable(this.t.workspaces, 'wgw')
    const wf = aliasedTable(this.t.workflows, 'wgf')
    const of = (kind: SQL) =>
      fieldOf(
        this.count(
          sql`${aliasedFrom(wf)} where ${wf.workspaceId} = ${w.id} and ${wf.kind} = ${kind}`,
        ),
      )
    const rows = await this.db
      .select({
        description: w.description,
        workflows: of(sql.raw(`'workflow'`)),
        functions: of(sql.raw(`'script'`)),
      })
      .from(w)
      .where(eq(w.id, workspaceId))
      .limit(1)
    return rows[0] ?? null
  }

  async workspaceWelcome(workspaceId: string, now: string): Promise<WorkspaceWelcomeRow | null> {
    const w = aliasedTable(this.t.workspaces, 'wwp')
    const p = aliasedTable(this.t.projects, 'wwr')
    const wf = aliasedTable(this.t.workflows, 'wwf')
    const from = aliasedTable(this.t.workspaces, 'wwo')
    const admins = this.fields.projectAdmins(p.id, p.organizationId, FIRST_ADMINS)
    const sharedHere = and(
      eq(wf.projectId, p.id),
      ne(wf.workspaceId, w.id),
      isNotNull(wf.sharedAt),
    )!
    const firstShared = sql`select ${wf.id} as id, ${wf.name} as name, ${wf.sharedAt} as at, ${from.name} as place, ${from.colour} as colour from ${aliasedFrom(wf)} inner join ${aliasedFrom(from)} on ${from.id} = ${wf.workspaceId} where ${sharedHere} order by ${wf.sharedAt} desc, ${wf.id} desc limit ${sql.raw(String(FIRST_SHARED))}`
    const shared = jsonArrayOf(
      this.dialect,
      {
        id: sql`x.id`,
        name: sql`x.name`,
        from: jsonObjectOf(this.dialect, { name: sql`x.place`, colour: sql`x.colour` }),
      },
      sql`x.at desc, x.id desc`,
    )
    const rows = await this.db
      .select({
        adminCount: admins.count,
        admins: admins.people,
        projectKeys: this.setup.projectKeys(p, now),
        variables: this.variables(p),
        sharedCount: this.count(sql`${aliasedFrom(wf)} where ${sharedHere}`),
        shared: sql`(select ${shared} from (${firstShared}) x)`,
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(eq(w.id, workspaceId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      projectAdmins: { count: row.adminCount, first: readJsonArray(row.admins) },
      projectKeys: row.projectKeys,
      variables: row.variables,
      shared: { count: row.sharedCount, first: readJsonArray(row.shared) },
    }
  }

  /** A workspace's workflows or functions, newest first, a page at a time. */
  async workspaceItems(
    workspaceId: string,
    kind: 'workflow' | 'script',
    filter: WorkspaceItemFilter,
    pagination?: PaginationParams,
  ): Promise<WorkspaceItemsPage | null> {
    const limit = clampLimit(pagination?.limit)
    const w = aliasedTable(this.t.workspaces, 'wiw')
    const wf = aliasedTable(this.t.workflows, 'wif')
    const any = aliasedTable(this.t.workflows, 'wia')
    const r = aliasedTable(this.t.workflowRuns, 'wir')
    const cursor = pagination?.cursor ? decodeCursor(pagination.cursor) : null
    const ours = and(eq(wf.workspaceId, w.id), eq(wf.kind, kind))!
    const page = and(ours, this.matches(wf, filter), this.before(wf, cursor))!
    const recent = sql`(select ${jsonArrayOfValues(this.dialect, sql`y.status`, sql`y.at desc`)} from (select ${r.status} as status, ${r.createdAt} as at from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id} and ${r.status} in (${FINISHED}) order by ${r.createdAt} desc limit ${sql.raw(String(RECENT_RUNS))}) y)`
    const list = jsonArrayOf(
      this.dialect,
      {
        id: wf.id,
        name: wf.name,
        description: wf.description,
        createdAt: isoText(this.dialect, wf.createdAt),
        deployed: jsonBool(this.dialect, this.fields.liveSomewhere(wf)),
        version: this.fields.latestDeployedVersion(wf),
        shared: jsonBool(this.dialect, sql`${wf.sharedAt} is not null`),
        recentRuns: nestedJson(this.dialect, recent),
        lastRunAt: sql`(select ${isoText(this.dialect, sql`max(${r.createdAt})`)} from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id})`,
      },
      sql`${wf.createdAt} desc, ${wf.id} desc`,
    )
    const sum = (condition: SQL) => sql`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`
    const counts = sql`(select ${jsonObjectOf(this.dialect, {
      all: sql`count(*)`,
      deployed: sum(sql`z.live = 1`),
      draft: sum(sql`z.live = 0`),
      failing: sum(sql`z.last in (${FAILED})`),
    })} from (select case when ${this.fields.liveSomewhere(wf)} then 1 else 0 end as live, ${this.lastFinished(wf)} as last from ${aliasedFrom(wf)} where ${ours}) z)`
    const rows = await this.db
      .select({
        hasItems: this.flag(
          sql`exists (select 1 from ${aliasedFrom(any)} where ${any.workspaceId} = ${w.id})`,
        ),
        counts: cursor ? sql`null` : fieldOf(counts),
        // The alias inside is its own scope: the page's ids, then their columns.
        items: fieldOf(this.newestOf(wf, page, limit, list)),
      })
      .from(w)
      .where(eq(w.id, workspaceId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      ...this.pageOf<WorkspaceItemRow>(row.items, limit),
      counts: readJsonObject(row.counts),
      empty: row.hasItems !== 1,
    }
  }

  async workspaceMembers(
    workspaceId: string,
    viewerId: string,
  ): Promise<WorkspaceMembersRow | null> {
    const w = aliasedTable(this.t.workspaces, 'wmw')
    const p = aliasedTable(this.t.projects, 'wmp')
    const rows = await this.db
      .select({
        people: this.fields.workspacePeople(w.id, p.id, p.organizationId),
        others: this.flag(this.otherWorkspace(viewerId, p, w)),
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(eq(w.id, workspaceId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      people: readPeople<WorkspacePersonRow>(row.people, this.dialect),
      hasOtherWorkspaces: row.others === 1,
    }
  }

  async moveTargets(workspaceId: string, viewerId: string): Promise<MoveTargetsRow | null> {
    const w = aliasedTable(this.t.workspaces, 'mtw')
    const p = aliasedTable(this.t.projects, 'mtp')
    const o = aliasedTable(this.t.workspaces, 'mto')
    const targets = jsonArrayOf(
      this.dialect,
      { id: o.id, slug: o.slug, name: o.name },
      sql`${o.createdAt}, ${o.id}`,
    )
    const rows = await this.db
      .select({
        targets: sql`(select ${targets} from ${aliasedFrom(o)} where ${o.projectId} = ${p.id} and ${o.id} <> ${w.id} and ${this.roleIn(viewerId, p, o)} in ('editor', 'admin'))`,
        others: this.flag(this.otherWorkspace(viewerId, p, w)),
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(eq(w.id, workspaceId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return { targets: readJsonArray(row.targets), onlyWorkspace: row.others !== 1 }
  }

  /** What can be moved out, both kinds, newest first. */
  async moveItems(
    workspaceId: string,
    pagination?: PaginationParams,
  ): Promise<MoveItemsPage | null> {
    const limit = clampLimit(pagination?.limit)
    const w = aliasedTable(this.t.workspaces, 'miw')
    const wf = aliasedTable(this.t.workflows, 'mif')
    const cursor = pagination?.cursor ? decodeCursor(pagination.cursor) : null
    const ours = eq(wf.workspaceId, w.id)
    const list = jsonArrayOf(
      this.dialect,
      {
        id: wf.id,
        name: wf.name,
        kind: wf.kind,
        createdAt: isoText(this.dialect, wf.createdAt),
        deployed: jsonBool(this.dialect, this.fields.liveSomewhere(wf)),
        version: this.fields.latestDeployedVersion(wf),
        shared: jsonBool(this.dialect, sql`${wf.sharedAt} is not null`),
      },
      sql`${wf.createdAt} desc, ${wf.id} desc`,
    )
    const rows = await this.db
      .select({
        total: cursor ? sql`null` : fieldOf(this.count(sql`${aliasedFrom(wf)} where ${ours}`)),
        items: fieldOf(this.newestOf(wf, and(ours, this.before(wf, cursor))!, limit, list)),
      })
      .from(w)
      .where(eq(w.id, workspaceId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return { ...this.pageOf<MoveItemRow>(row.items, limit), total: row.total }
  }

  /** The rows after `cursor`, newest first. */
  private before(wf: AnyTable, cursor: ReturnType<typeof decodeCursor> | null): SQL | undefined {
    if (!cursor) return undefined
    return or(
      lt(wf.createdAt, cursor.timestamp),
      and(eq(wf.createdAt, cursor.timestamp), lt(wf.id, cursor.id)),
    )
  }

  /** `list` over the newest `limit` (and one more, for the cursor) of the workflows matching `page`. */
  private newestOf(wf: AnyTable, page: SQL, limit: number, list: SQL): SQL {
    const ids = sql`select ${wf.id} from ${aliasedFrom(wf)} where ${page} order by ${wf.createdAt} desc, ${wf.id} desc limit ${sql.raw(String(limit + 1))}`
    return sql`(select ${list} from ${aliasedFrom(wf)} where ${wf.id} in (select id from (${ids}) ids))`
  }

  /** A page of `newestOf`. When a row was made places the next page; no row draws it. */
  private pageOf<T>(json: unknown, limit: number): { data: T[]; nextCursor: string | null } {
    const { data, nextCursor } = paginateResults(
      readJsonArray<T & { id: string; createdAt: string }>(json),
      limit,
      (item) => item.createdAt,
    )
    return { data: data.map(({ createdAt: _, ...item }) => item as T), nextCursor }
  }

  private matches(wf: AnyTable, filter: WorkspaceItemFilter): SQL | undefined {
    if (filter === 'deployed') return this.fields.liveSomewhere(wf)
    if (filter === 'draft') return sql`not ${this.fields.liveSomewhere(wf)}`
    if (filter === 'failing') return sql`${this.lastFinished(wf)} in (${FAILED})`
    return undefined
  }

  /** The status of its latest finished run: one still going says nothing yet. */
  private lastFinished(wf: AnyTable): SQL {
    const r = aliasedTable(this.t.workflowRuns, 'wlr')
    return sql`(select ${r.status} from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id} and ${r.status} in (${FINISHED}) order by ${r.createdAt} desc limit 1)`
  }

  /** Whether the viewer can open the workspace `w` of project `p`. */
  private opens(viewerId: string, p: AnyTable, w: AnyTable): SQL {
    return sql`${this.roleIn(viewerId, p, w)} is not null`
  }

  private roleIn(viewerId: string, p: AnyTable, w: AnyTable): SQL {
    return this.fields.roles.workspaceRoleOf(viewerId, {
      organizationId: p.organizationId,
      projectId: p.id,
      workspaceId: w.id,
    })
  }

  /** The viewer can open a workspace of the project besides `w`. */
  private otherWorkspace(viewerId: string, p: AnyTable, w: AnyTable): SQL {
    const o = aliasedTable(this.t.workspaces, 'pow')
    return sql`exists (select 1 from ${aliasedFrom(o)} where ${o.projectId} = ${p.id} and ${o.id} <> ${w.id} and ${this.opens(viewerId, p, o)})`
  }

  /** Every variable a workspace of the project inherits. */
  private variables(p: AnyTable): SQL<number> {
    return sql<number>`(${this.setup.orgVariables(p)} + ${this.setup.projectVariables(p)})`.mapWith(
      Number,
    )
  }

  private count(from: SQL): SQL<number> {
    return sql<number>`(select count(*) from ${from})`.mapWith(Number)
  }

  private flag(condition: SQL): SQL<number> {
    return fieldOf(sql<number>`case when ${condition} then 1 else 0 end`.mapWith(Number))
  }
}
