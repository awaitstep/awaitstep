import { eq, and, desc, or, lt, sql, aliasedTable } from 'drizzle-orm'
import type { InstalledNodeBundle, InstalledNodeRow, NodeUsage } from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import { aliasedFrom, fieldOf, idList, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** Where a node's use is counted: the organization's workflows and their current versions. */
export interface NodeUsageTables {
  workflows: AnyTable
  workflowVersions: AnyTable
  projects: AnyTable
}

export class InstalledNodesAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private usageTables?: NodeUsageTables,
    private dialect: Dialect = 'sqlite',
  ) {}

  /**
   * Each installed node, its version, and how many of the organization's workflows use it
   * in their current version — one statement. Drafts saved after the current
   * version don't count. The count reads every current version's graph once,
   * whatever the number of installed nodes; with `counted` false it is not
   * made at all and every usage is 0 (the filter bar shows none).
   */
  async usage(organizationId: string, counted = true): Promise<NodeUsage[]> {
    if (!this.usageTables) throw new Error('Node usage needs the workflow tables')
    const i = this.table
    const fields = {
      nodeId: i.nodeId,
      version: i.version,
      // What the installed bundle calls itself: a node gone from the registry still shows.
      name: fieldOf(this.definitionField('name')),
      category: fieldOf(this.definitionField('category')),
      description: fieldOf(this.definitionField('description')),
    }
    // In the order they were installed, said outright: which index reads them must not decide it.
    const oldestFirst = [i.installedAt, i.id]
    if (!counted) {
      const rows = await this.db
        .select({ ...fields, usage: sql<number>`0`.mapWith(Number) })
        .from(i)
        .where(eq(i.organizationId, organizationId))
        .orderBy(...oldestFirst)
      return rows as NodeUsage[]
    }
    const w = aliasedTable(this.usageTables.workflows, 'nuw')
    const v = aliasedTable(this.usageTables.workflowVersions, 'nuv')
    const p = aliasedTable(this.usageTables.projects, 'nup')
    // Each current version's nodes as rows, and the type of each.
    const [nodes, type] =
      this.dialect === 'pg'
        ? [
            sql`cross join lateral jsonb_array_elements(${v.ir}::jsonb -> 'nodes') as un`,
            sql`un ->> 'type'`,
          ]
        : [sql`, json_each(${v.ir}, '$.nodes') as un`, sql`json_extract(un.value, '$.type')`]
    // How many workflows place each node type: a workflow counts once however often it does.
    const used = sql`(select ${type} as node_type, count(distinct ${w.id}) as workflows from ${aliasedFrom(w)} inner join ${aliasedFrom(p)} on ${p.id} = ${w.projectId} inner join ${aliasedFrom(v)} on ${v.id} = ${w.currentVersionId}${nodes} where ${p.organizationId} = ${organizationId} group by 1) nuu`
    const rows = await this.db
      .select({ ...fields, usage: sql<number>`coalesce(nuu.workflows, 0)`.mapWith(Number) })
      .from(i)
      .leftJoin(used, sql`nuu.node_type = ${i.nodeId}`)
      .where(eq(i.organizationId, organizationId))
      .orderBy(...oldestFirst)
    return (rows as NodeUsage[]).map((row) => ({ ...row, usage: Number(row.usage) }))
  }

  /** A field of the installed bundle's definition, as text (null when absent). */
  private definitionField(field: 'name' | 'category' | 'description') {
    const bundle = this.table.bundle
    return this.dialect === 'pg'
      ? sql<string | null>`(${bundle}::jsonb #>> ${`{definition,${field}}`})`
      : sql<string | null>`json_extract(${bundle}, ${`$.definition.${field}`})`
  }

  /**
   * Installs the node unless the organization already has it: the index on
   * (organization, node) decides, so two installs at once are one install and
   * the other is told so. Null when it was already installed.
   */
  async install(data: {
    id: string
    organizationId: string
    nodeId: string
    version: string
    bundle: string
    installedBy: string
  }): Promise<InstalledNodeRow | null> {
    const now = new Date().toISOString()
    const row = {
      id: data.id,
      organizationId: data.organizationId,
      nodeId: data.nodeId,
      version: data.version,
      bundle: data.bundle,
      installedBy: data.installedBy,
      installedAt: now,
      updatedAt: now,
    }
    const written = await this.db
      .insert(this.table)
      .values(row)
      .onConflictDoNothing({ target: [this.table.organizationId, this.table.nodeId] })
      .returning({ id: this.table.id })
    if (written.length === 0) return null
    const { bundle: _bundle, organizationId: _organization, ...installed } = row
    return installed
  }

  /** An install as its list and its writes answer it: never the bundle. */
  private rowColumns() {
    const t = this.table
    return {
      id: t.id,
      nodeId: t.nodeId,
      version: t.version,
      installedBy: t.installedBy,
      installedAt: t.installedAt,
      updatedAt: t.updatedAt,
    }
  }

  /** Removes the install and answers what it was, by its own name; null when there was none. */
  async uninstall(
    organizationId: string,
    nodeId: string,
  ): Promise<{ version: string; name: string | null } | null> {
    const rows = await this.db
      .delete(this.table)
      .where(and(eq(this.table.organizationId, organizationId), eq(this.table.nodeId, nodeId)))
      .returning({ version: this.table.version, name: this.definitionField('name') })
    return rows[0] ?? null
  }

  async listByOrganization(
    organizationId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<InstalledNodeRow>> {
    const limit = clampLimit(pagination?.limit)
    const conditions = [eq(this.table.organizationId, organizationId)]
    if (pagination?.cursor) {
      const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
      conditions.push(
        or(
          lt(this.table.installedAt, timestamp),
          and(eq(this.table.installedAt, timestamp), lt(this.table.id, cursorId)),
        )!,
      )
    }
    const rows: InstalledNodeRow[] = await this.db
      .select(this.rowColumns())
      .from(this.table)
      .where(and(...conditions))
      .orderBy(desc(this.table.installedAt), desc(this.table.id))
      .limit(limit + 1)
    return paginateResults(rows, limit, (r) => r.installedAt)
  }

  /**
   * The bundles a node registry is built from, in one statement and with no
   * page cap: every node the organization installed, or only the ones named
   * (`nodeIds`, the types a workflow uses). No names asked for, none read.
   * Newest install first, as the list orders them.
   */
  async listBundles(
    organizationId: string,
    nodeIds?: readonly string[],
  ): Promise<InstalledNodeBundle[]> {
    if (nodeIds && nodeIds.length === 0) return []
    const conditions = [eq(this.table.organizationId, organizationId)]
    // One bound parameter however many are named (D1 takes 100 a statement).
    if (nodeIds) conditions.push(sql`${this.table.nodeId} in ${idList(this.dialect, [...nodeIds])}`)
    return this.db
      .select({ bundle: this.table.bundle })
      .from(this.table)
      .where(and(...conditions))
      .orderBy(desc(this.table.installedAt), desc(this.table.id))
  }

  /** Which of the named nodes the organization has installed: ids only, one statement. */
  async installedIds(organizationId: string, nodeIds: readonly string[]): Promise<string[]> {
    if (nodeIds.length === 0) return []
    const rows: { nodeId: string }[] = await this.db
      .select({ nodeId: this.table.nodeId })
      .from(this.table)
      .where(
        and(
          eq(this.table.organizationId, organizationId),
          sql`${this.table.nodeId} in ${idList(this.dialect, [...nodeIds])}`,
        ),
      )
    return rows.map((row) => row.nodeId)
  }

  /** The version the organization has installed, without its bundle; null when it has none. */
  async installedVersion(organizationId: string, nodeId: string): Promise<string | null> {
    const rows: { version: string }[] = await this.db
      .select({ version: this.table.version })
      .from(this.table)
      .where(and(eq(this.table.organizationId, organizationId), eq(this.table.nodeId, nodeId)))
      .limit(1)
    return rows[0]?.version ?? null
  }

  /** Replaces the installed bundle and answers the install, without the bundle; null when the node is not installed. */
  async updateBundle(
    organizationId: string,
    nodeId: string,
    data: { version: string; bundle: string },
  ): Promise<InstalledNodeRow | null> {
    const t = this.table
    const rows = await this.db
      .update(t)
      .set({ version: data.version, bundle: data.bundle, updatedAt: new Date().toISOString() })
      .where(and(eq(t.organizationId, organizationId), eq(t.nodeId, nodeId)))
      .returning(this.rowColumns())
    return rows[0] ?? null
  }
}
