import { aliasedTable, and, asc, desc, eq, gt, or, sql, type SQL } from 'drizzle-orm'
import type {
  AccountOptionRow,
  DefaultAccountOptionRow,
  ProjectAccountRow,
  ProjectAccountsPage,
  ProjectAccountTotals,
} from '../account-page-types.js'
import type { TokenCrypto } from '../crypto.js'
import {
  clampLimit,
  decodeNameCursor,
  paginateByName,
  type PaginatedResult,
  type PaginationParams,
} from '../pagination.js'
import type { ProjectWorkspaceConnectionRow } from '../types.js'
import { servesProject } from './connection-reach.js'
import {
  aliasedFrom,
  fieldOf,
  jsonObjectOf,
  readJsonArray,
  readJsonObject,
  type Dialect,
} from './json-array.js'
import type { ProjectConnectionTables } from './project-connections.js'
import { ProjectAccountFields } from './project-account-fields.js'
import type { RoleFields } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

type ReadAccount = Omit<
  ProjectAccountRow,
  'id' | 'isDefault' | 'available' | 'deployments' | 'deployedFrom'
> & {
  id: string | null
  sortName: string
  isDefault: number
  available: number
  deploymentCount: number
  lastDeployAt: string | null
  deployedFrom: unknown
  totals: unknown
}

/** A project's accounts as its pages read them. The caller holds the project to its reader. */
export class AccountPagesAdapter {
  private fields: ProjectAccountFields

  constructor(
    private db: AnyTable,
    private t: ProjectConnectionTables,
    private dialect: Dialect,
    private crypto?: TokenCrypto,
    roles?: RoleFields,
  ) {
    this.fields = new ProjectAccountFields(t, dialect, roles)
  }

  private async decrypted(value: string): Promise<string> {
    if (!this.crypto) return value
    try {
      return await this.crypto.decrypt(value)
    } catch {
      return value
    }
  }

  private flag(condition: SQL): SQL<number> {
    return sql<number>`(case when ${condition} then 1 else 0 end)`.mapWith(Number)
  }

  private attached(c: AnyTable, p: AnyTable, condition?: (pc: AnyTable) => SQL): SQL {
    const pc = aliasedTable(this.t.projectConnections, 'apc')
    return sql`exists (select 1 from ${aliasedFrom(pc)} where ${pc.projectId} = ${p.id} and ${pc.connectionId} = ${c.id}${condition ? sql` and ${condition(pc)}` : sql``})`
  }

  private flaggedDefault(c: AnyTable, p: AnyTable): SQL {
    return this.attached(c, p, (pc) => sql`${pc.isDefault} = ${this.fields.yes()}`)
  }

  /** The project's accounts: in its organization, and added to it or its own. */
  private listed(c: AnyTable, p: AnyTable): SQL {
    return sql`(${c.organizationId} = ${p.organizationId} and ${this.attached(c, p)})`
  }

  /** Read from the project, so the totals come even with no account to list. */
  async projectAccounts(
    projectId: string,
    viewerId: string,
    page: PaginationParams = {},
  ): Promise<ProjectAccountsPage> {
    const p = aliasedTable(this.t.projects, 'pap')
    const c = aliasedTable(this.t.connections, 'pac')
    const limit = clampLimit(page.limit)
    const serves = servesProject(this.dialect, this.t, c, p.id)
    const flagged = this.flaggedDefault(c, p)
    // The default sorts before any name.
    const sortName = sql<string>`(case when ${flagged} then '' else ${c.name} end)`
    const after = page.cursor ? decodeNameCursor(page.cursor) : null
    const usage = this.fields.usageOf(c, p, viewerId)
    const rows: ReadAccount[] = await this.db
      .select({
        id: c.id,
        sortName: fieldOf(sortName),
        provider: c.provider,
        name: c.name,
        credentials: c.credentials,
        createdByName: fieldOf(this.fields.creatorName(c)),
        scope: fieldOf(this.fields.scopeOf(c)),
        tokenStatus: c.tokenStatus,
        tokenExpiresAt: c.tokenExpiresAt,
        // A default the project can no longer use is no default (it resolves as none for deploys too).
        isDefault: fieldOf(this.flag(sql`${flagged} and ${serves}`)),
        available: fieldOf(this.flag(serves)),
        deploymentCount: fieldOf(usage.count.mapWith(Number)),
        lastDeployAt: fieldOf(usage.lastAt),
        deployedFrom: fieldOf(usage.from),
        totals: after ? sql<null>`null` : fieldOf(this.totals(p)),
      })
      .from(p)
      .leftJoin(
        c,
        and(
          this.listed(c, p),
          after
            ? sql`(${sortName} > ${after.name} or (${sortName} = ${after.name} and ${c.id} > ${after.id}))`
            : undefined,
        ),
      )
      .where(eq(p.id, projectId))
      .orderBy(sortName, asc(c.id))
      .limit(limit + 1)
    const accounts = rows.filter((row) => row.id !== null)
    const listed = paginateByName(
      accounts.map((row) => ({ row, id: row.id!, name: row.sortName })),
      limit,
    )
    return {
      data: await Promise.all(listed.data.map(({ row }) => this.account(row))),
      nextCursor: listed.nextCursor,
      totals: readJsonObject<ProjectAccountTotals>(rows[0]?.totals),
    }
  }

  private async account(row: ReadAccount): Promise<ProjectAccountRow> {
    return {
      id: row.id!,
      provider: row.provider,
      name: row.name,
      credentials: await this.decrypted(row.credentials),
      createdByName: row.createdByName,
      scope: row.scope,
      tokenStatus: row.tokenStatus,
      tokenExpiresAt: row.tokenExpiresAt,
      isDefault: row.isDefault === 1,
      available: row.available === 1,
      deployments: { count: row.deploymentCount, lastAt: row.lastDeployAt },
      deployedFrom: readJsonArray<string>(row.deployedFrom),
    }
  }

  private totals(p: AnyTable): SQL {
    const c = aliasedTable(this.t.connections, 'ptc')
    const any = aliasedTable(this.t.connections, 'pta')
    const org = aliasedTable(this.t.connections, 'pto')
    const serves = servesProject(this.dialect, this.t, c, p.id)
    const sum = (condition: SQL) => sql`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`
    const addable = sql`(case when exists (select 1 from ${aliasedFrom(any)} where ${this.listed(any, p)}) then null else (select count(*) from ${aliasedFrom(org)} where ${org.organizationId} = ${p.organizationId} and ${org.projectId} is null and ${servesProject(this.dialect, this.t, org, p.id)}) end)`
    return sql`(select ${jsonObjectOf(this.dialect, {
      available: sum(sql`${c.projectId} is null and ${serves}`),
      owned: sum(sql`${c.projectId} is not null`),
      gone: sum(sql`${c.projectId} is null and not ${serves}`),
      addable,
    })} from ${aliasedFrom(c)} where ${this.listed(c, p)})`
  }

  async workspaceAccounts(
    projectId: string,
    viewerId: string,
    page: PaginationParams = {},
  ): Promise<PaginatedResult<ProjectWorkspaceConnectionRow>> {
    const p = aliasedTable(this.t.projects, 'wap')
    const w = aliasedTable(this.t.workspaces, 'waw')
    const c = aliasedTable(this.t.connections, 'wac')
    const limit = clampLimit(page.limit)
    const after = page.cursor ? decodeNameCursor(page.cursor) : null
    const account = this.fields.workspaceAccount(w, p)
    const rows: (Omit<ProjectWorkspaceConnectionRow, 'workspaceId'> & { id: string })[] =
      await this.db
        .select({
          id: w.id,
          name: w.name,
          connectionId: fieldOf(account.connectionId),
          connectionName: fieldOf(account.connectionName),
          source: fieldOf(account.source),
          lastDeployAt: fieldOf(this.fields.workspaceLastDeployAt(w)),
        })
        .from(w)
        .innerJoin(p, eq(p.id, w.projectId))
        .where(
          and(
            eq(p.id, projectId),
            this.fields.workspaceVisible(viewerId, w, p),
            sql`exists (select 1 from ${aliasedFrom(c)} where ${this.listed(c, p)})`,
            after
              ? or(gt(w.name, after.name), and(eq(w.name, after.name), gt(w.id, after.id)))
              : undefined,
          ),
        )
        .orderBy(asc(w.name), asc(w.id))
        .limit(limit + 1)
    const { data, nextCursor } = paginateByName(rows, limit)
    return { data: data.map(({ id, ...row }) => ({ workspaceId: id, ...row })), nextCursor }
  }

  async options(projectId: string): Promise<AccountOptionRow[]> {
    const p = aliasedTable(this.t.projects, 'aop')
    const c = aliasedTable(this.t.connections, 'aoc')
    const isDefault = this.flag(this.flaggedDefault(c, p))
    const rows: (Omit<AccountOptionRow, 'isDefault'> & { isDefault: number })[] = await this.db
      .select({ id: c.id, name: c.name, isDefault: fieldOf(isDefault) })
      .from(p)
      .innerJoin(c, this.fields.usable(c, p))
      .where(eq(p.id, projectId))
      .orderBy(desc(isDefault), asc(c.name), asc(c.id))
    return rows.map((row) => ({ ...row, isDefault: row.isDefault === 1 }))
  }

  async defaultOptions(projectId: string): Promise<DefaultAccountOptionRow[]> {
    const p = aliasedTable(this.t.projects, 'dop')
    const c = aliasedTable(this.t.connections, 'doc')
    const attached = this.flag(this.attached(c, p))
    const rows: (Omit<DefaultAccountOptionRow, 'attached'> & { attached: number })[] = await this.db
      .select({
        id: c.id,
        name: c.name,
        scope: fieldOf(this.fields.scopeOf(c)),
        attached: fieldOf(attached),
      })
      .from(p)
      .innerJoin(
        c,
        sql`(${c.organizationId} = ${p.organizationId} and ${servesProject(this.dialect, this.t, c, p.id)} and (${c.projectId} is null or ${this.attached(c, p)}))`,
      )
      .where(eq(p.id, projectId))
      .orderBy(desc(attached), desc(this.flag(this.flaggedDefault(c, p))), asc(c.name), asc(c.id))
    return rows.map((row) => ({ ...row, attached: row.attached === 1 }))
  }

  async accountWorkspaces(
    projectId: string,
    connectionId: string,
    viewerId: string,
  ): Promise<string[]> {
    const p = aliasedTable(this.t.projects, 'awp')
    const w = aliasedTable(this.t.workspaces, 'aww')
    const rows: { name: string }[] = await this.db
      .select({ name: w.name })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(
        and(
          eq(p.id, projectId),
          sql`${this.fields.overrideOf(w.id, p)} = ${connectionId}`,
          this.fields.workspaceVisible(viewerId, w, p),
        ),
      )
      .orderBy(asc(w.name), asc(w.id))
    return rows.map((row) => row.name)
  }
}
