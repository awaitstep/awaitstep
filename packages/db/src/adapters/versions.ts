import {
  eq,
  desc,
  and,
  or,
  lt,
  gt,
  notExists,
  sql,
  aliasedTable,
  getTableColumns,
  type SQL,
} from 'drizzle-orm'
import type {
  CreateVersionData,
  LatestGraph,
  LatestVersionForSave,
  NameSwitchRead,
  VersionLockRecord,
  VersionDeleteCheck,
  WorkflowVersion,
  WorkflowVersionListItem,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import { aliasedFrom } from './json-array.js'
import { boundFields } from './insert-where.js'
import { atomicallyReturning } from './atomic.js'
import { isUniqueViolation } from '../db-errors.js'
import { keepsItsVersion, liveOnItsAccount, onItsWay } from './live-deployment.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** A driver's boolean: pg's own, sqlite's 0/1. */
function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 't'
}

export class VersionsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private user: AnyTable,
    private workflows: AnyTable,
    private deployments: AnyTable,
    private dialect: 'sqlite' | 'pg' = 'sqlite',
  ) {}

  /** A new version's row, all but its number. */
  newRow(data: CreateVersionData, now: string): Omit<WorkflowVersion, 'version'> {
    return {
      id: data.id,
      workflowId: data.workflowId,
      ir: data.ir,
      // The four dead source columns, written as what they now permanently
      // mean. W0 removed the stored-source mode they belonged to and no
      // caller can ask for anything else; they are spelled out here rather
      // than left to the column defaults because the row this returns has to
      // match what the insert left in the table. The Phase 2 cleanup
      // migration drops them, and this block goes with it. `manifest` has no
      // writer at all — a deploy pins the step manifest it shipped in its own
      // `deployments.config_snapshot`, which is what run telemetry reads.
      sourceMode: 'generated',
      source: null,
      manifest: null,
      baseGeneratedHash: null,
      locked: 0,
      createdBy: data.createdBy ?? null,
      createdAt: now,
    }
  }

  /**
   * The INSERT of a new version, not yet run; it answers the row's number.
   * Without a number it takes MAX(version)+1 in the INSERT itself. SQLite
   * serializes writers so that is fully atomic; Postgres can still collide
   * under concurrency (two INSERTs reading the same MAX), and the unique
   * index's loser tries again.
   */
  insertQuery(
    tx: AnyTable,
    data: CreateVersionData,
    now: string,
    /** Inserts only while a row of `from` matches `condition`. */
    onlyWhile?: { from: AnyTable; condition: SQL },
  ): AnyTable {
    const version =
      data.version ??
      sql`(SELECT COALESCE(MAX(${sql.raw('version')}), 0) + 1 FROM ${this.table} WHERE ${sql.raw('workflow_id')} = ${data.workflowId})`
    const row = this.newRow(data, now)
    const insert = tx.insert(this.table)
    if (!onlyWhile) {
      return insert.values({ ...row, version }).returning({ version: this.table.version })
    }
    // The number is bound like the rest when given, and worked out in the statement when not.
    const fields = {
      ...boundFields(this.table, { ...row, version: data.version }),
      ...(data.version === undefined && { version }),
    }
    return insert
      .select(tx.select(fields).from(onlyWhile.from).where(onlyWhile.condition))
      .returning({ version: this.table.version })
  }

  async create(data: CreateVersionData): Promise<WorkflowVersion> {
    for (let attempt = 0; ; attempt++) {
      const now = new Date().toISOString()
      try {
        const inserted = await this.insertQuery(this.db, data, now)
        return { ...this.newRow(data, now), version: inserted[0]!.version }
      } catch (err) {
        // An explicit number that is taken is the caller's lost race to read.
        if (data.version === undefined && attempt < 2 && isUniqueViolation(err)) continue
        throw err
      }
    }
  }

  /** The workflow's version: another workflow's is not found, by the read itself. */
  async getForWorkflow(workflowId: string, id: string): Promise<WorkflowVersion | null> {
    const rows = await this.db
      .select()
      .from(this.table)
      .where(and(eq(this.table.id, id), eq(this.table.workflowId, workflowId)))
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * The version a revert brings back, with how many nodes the workflow's
   * latest version holds (0 when its document has no node list): what the
   * revert is judged by as a save. One statement.
   */
  async getForRevert(
    workflowId: string,
    id: string,
  ): Promise<{ version: WorkflowVersion; latestNodes: number } | null> {
    const lv = aliasedTable(this.table, 'rlv')
    const nodes =
      this.dialect === 'pg'
        ? sql`json_array_length(case when json_typeof((${lv.ir})::json->'nodes') = 'array' then (${lv.ir})::json->'nodes' else '[]'::json end)`
        : sql`json_array_length(${lv.ir}, '$.nodes')`
    const rows = await this.db
      .select({
        ...getTableColumns(this.table),
        latestNodes: sql<unknown>`coalesce((select ${nodes} from ${aliasedFrom(lv)} where ${lv.workflowId} = ${workflowId} order by ${lv.version} desc limit 1), 0)`,
      })
      .from(this.table)
      .where(and(eq(this.table.id, id), eq(this.table.workflowId, workflowId)))
      .limit(1)
    const row = rows[0] as (WorkflowVersion & { latestNodes: unknown }) | undefined
    if (!row) return null
    const { latestNodes, ...version } = row
    return { version, latestNodes: Number(latestNodes) || 0 }
  }

  /**
   * The workflow's latest version (highest number), with whether it has ever
   * gone out on any account — live there now, since taken down, or on its
   * way out in a deploy still running. A save starts a new version after
   * that one, else it saves over it. One statement.
   */
  async latestForSave(workflowId: string): Promise<LatestVersionForSave | null> {
    const d = aliasedTable(this.deployments, 'lsd')
    // Select-list columns go unqualified: the outer version is named outright.
    const outerId = sql.raw('"workflow_versions"."id"')
    const rows = await this.db
      .select({
        ...getTableColumns(this.table),
        everDeployed: sql<unknown>`exists (select 1 from ${aliasedFrom(d)} where ${d.workflowId} = ${workflowId} and ${d.versionId} = ${outerId} and ${keepsItsVersion(d)})`,
      })
      .from(this.table)
      .where(eq(this.table.workflowId, workflowId))
      .orderBy(desc(this.table.version))
      .limit(1)
    const row = rows[0] as (WorkflowVersion & { everDeployed: unknown }) | undefined
    if (!row) return null
    const { everDeployed, ...version } = row
    return { version, everDeployed: truthy(everDeployed) }
  }

  /**
   * What the offer to switch a workflow's names in code reads: its latest
   * version's graph and whether someone chose to keep the older names. One
   * statement; null for a workflow with no version.
   */
  async nameSwitchRead(workflowId: string): Promise<NameSwitchRead | null> {
    const wf = this.workflows
    const v = this.table
    const rows = await this.db
      .select({
        version: v.version,
        ir: v.ir,
        kept: sql<unknown>`${sql.raw('"workflows"."older_names_kept_at"')} is not null`,
      })
      .from(v)
      .innerJoin(wf, eq(wf.id, v.workflowId))
      .where(eq(v.workflowId, workflowId))
      .orderBy(desc(v.version))
      .limit(1)
    const row = rows[0] as { version: number; ir: string; kept: unknown } | undefined
    if (!row) return null
    return { ...row, kept: truthy(row.kept) }
  }

  /** Records that the older names are kept, once: the first answer's time stays. */
  async keepOlderNames(workflowId: string): Promise<void> {
    const wf = this.workflows
    await this.db
      .update(wf)
      .set({ olderNamesKeptAt: sql`coalesce(${wf.olderNamesKeptAt}, ${new Date().toISOString()})` })
      .where(eq(wf.id, workflowId))
  }

  /** The newest version's graph, with only what an agent reading it needs. */
  async latestGraph(workflowId: string): Promise<LatestGraph | null> {
    const v = this.table
    const rows = await this.db
      .select({ id: v.id, version: v.version, ir: v.ir, createdAt: v.createdAt })
      .from(v)
      .where(eq(v.workflowId, workflowId))
      .orderBy(desc(v.version))
      .limit(1)
    return (rows[0] as LatestGraph | undefined) ?? null
  }

  /** By version number, not `createdAt`: an in-place save moves `createdAt`, and clocks can disagree. */
  async getLatest(workflowId: string): Promise<WorkflowVersion | null> {
    const rows = await this.db
      .select()
      .from(this.table)
      .where(eq(this.table.workflowId, workflowId))
      .orderBy(desc(this.table.version))
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * The conditional save-over of a draft, not yet run. What the caller read
   * rides in the UPDATE's WHERE, so the lost writer changes nothing instead
   * of racing: the row still holds the text read, is still the workflow's
   * newest version, and has still never gone out on any account, a deploy
   * still running included (a version that went out is kept as it shipped,
   * and the save starts the next one).
   * `ir` is text on both dialects and the comparison runs once, on the
   * primary-key hit. It answers the row's lock and time as saved.
   */
  saveOverQuery(
    tx: AnyTable,
    latest: Pick<WorkflowVersion, 'id' | 'workflowId' | 'version' | 'ir'>,
    patch: { ir: string; createdBy: string; createdAt: string },
  ): AnyTable {
    const t = this.table
    const d = aliasedTable(this.deployments, 'sod')
    const newer = tx
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.workflowId, latest.workflowId), gt(t.version, latest.version)))
    // Named columns, never the caller's object: a save writes these three.
    const written = { ir: patch.ir, createdBy: patch.createdBy, createdAt: patch.createdAt }
    return tx
      .update(t)
      .set(written)
      .where(
        and(
          eq(t.id, latest.id),
          eq(t.ir, latest.ir),
          notExists(newer),
          sql`not exists (select 1 from ${aliasedFrom(d)} where ${d.workflowId} = ${latest.workflowId} and ${d.versionId} = ${latest.id} and ${keepsItsVersion(d)})`,
        ),
      )
      .returning({ locked: t.locked, createdAt: t.createdAt })
  }

  /**
   * The UPDATE that points the workflow at version `versionId`, not yet run.
   * `workflows.current_version_id` follows the highest version number: the
   * "not already at or past it" test is a correlated subquery in the UPDATE,
   * so a creator whose pointer write lands after a later creator's leaves it
   * alone.
   */
  advanceCurrentQuery(
    tx: AnyTable,
    workflowId: string,
    versionId: string,
    now: string,
    onlyIf?: SQL,
  ): AnyTable {
    const t = this.table
    const mine = aliasedTable(t, 'acm')
    const alreadyAhead = tx
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.id, this.workflows.currentVersionId),
          sql`${t.version} >= (select ${mine.version} from ${aliasedFrom(mine)} where ${mine.id} = ${versionId})`,
        ),
      )
    return tx
      .update(this.workflows)
      .set({ currentVersionId: versionId, updatedAt: now })
      .where(and(eq(this.workflows.id, workflowId), notExists(alreadyAhead), onlyIf))
      .returning({ id: this.workflows.id })
  }

  async listByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<WorkflowVersionListItem>> {
    const limit = clampLimit(pagination?.limit)
    const conditions = [eq(this.table.workflowId, workflowId)]
    if (pagination?.cursor) {
      const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
      conditions.push(
        or(
          lt(this.table.createdAt, timestamp),
          and(eq(this.table.createdAt, timestamp), lt(this.table.id, cursorId)),
        )!,
      )
    }
    // The author's name in the same statement.
    const rows: WorkflowVersionListItem[] = await this.db
      .select({
        id: this.table.id,
        workflowId: this.table.workflowId,
        version: this.table.version,
        locked: this.table.locked,
        createdAt: this.table.createdAt,
        createdByName: this.user.name,
      })
      .from(this.table)
      .leftJoin(this.user, eq(this.user.id, this.table.createdBy))
      .where(and(...conditions))
      .orderBy(desc(this.table.createdAt), desc(this.table.id))
      .limit(limit + 1)
    return paginateResults(rows, limit, (r) => r.createdAt)
  }

  /**
   * Locks or unlocks a version and answers it as written, in one statement.
   * The workflow rides in the WHERE, so another workflow's version is not
   * touched and reads as missing: null.
   */
  async setLocked(
    versionId: string,
    workflowId: string,
    locked: boolean,
  ): Promise<VersionLockRecord | null> {
    const t = this.table
    const rows: VersionLockRecord[] = await this.db
      .update(t)
      .set({ locked: locked ? 1 : 0 })
      .where(and(eq(t.id, versionId), eq(t.workflowId, workflowId)))
      .returning({
        id: t.id,
        workflowId: t.workflowId,
        version: t.version,
        locked: t.locked,
        createdAt: t.createdAt,
      })
    return rows[0] ?? null
  }

  /**
   * What decides whether a version may be deleted, in one statement: its
   * number and lock, how many newer versions the workflow has, whether it is
   * the workflow's current version, and whether it is live on any of the
   * workflow's accounts or on its way out in a deploy still running. Null
   * when it isn't that workflow's version.
   */
  async deleteCheck(versionId: string, workflowId: string): Promise<VersionDeleteCheck | null> {
    const t = this.table
    const w = this.workflows
    const d = aliasedTable(this.deployments, 'dcd')
    const newer = aliasedTable(this.deployments, 'dcn')
    const rows = await this.db
      .select({
        version: t.version,
        locked: t.locked,
        newerVersions: sql<
          number | string
        >`(select count(*) from ${t} newer where newer.workflow_id = ${workflowId} and newer.version > ${OUTER_VERSION})`,
        isCurrent: sql<unknown>`exists (select 1 from ${w} where ${w.id} = ${workflowId} and ${w.currentVersionId} = ${versionId})`,
        isLive: sql<unknown>`exists (select 1 from ${aliasedFrom(d)} where ${d.workflowId} = ${workflowId} and ${d.versionId} = ${versionId} and (${liveOnItsAccount(d, newer)} or ${onItsWay(d)}))`,
      })
      .from(t)
      .where(and(eq(t.id, versionId), eq(t.workflowId, workflowId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      version: row.version,
      locked: row.locked === 1,
      newerVersions: Number(row.newerVersions),
      isCurrent: truthy(row.isCurrent),
      isLive: truthy(row.isLive),
    }
  }

  /**
   * Deletes the workflow's version while every rule still lets it go: it is
   * not locked, not the workflow's current version, not live on any account
   * nor on its way out in a deploy still running, and at least `keep`
   * versions are newer. The rules ride in the DELETE, so
   * a lock, a deploy or a revert landing beside it cannot slip a protected
   * version out. Answers the deleted version's number; null when nothing was
   * deleted (`deleteCheck` then says which rule held it, or that it is gone).
   */
  async deleteIfAllowed(
    versionId: string,
    workflowId: string,
    keep: number,
  ): Promise<number | null> {
    const t = this.table
    const w = this.workflows
    const d = aliasedTable(this.deployments, 'did')
    const newer = aliasedTable(this.deployments, 'din')
    const remove = (tx: AnyTable) =>
      tx
        .delete(t)
        .where(
          and(
            eq(t.id, versionId),
            eq(t.workflowId, workflowId),
            eq(t.locked, 0),
            sql`not exists (select 1 from ${w} where ${w.id} = ${workflowId} and ${w.currentVersionId} = ${versionId})`,
            sql`(select count(*) from ${t} newer where newer.workflow_id = ${workflowId} and newer.version > ${OUTER_VERSION}) >= ${keep}`,
            sql`not exists (select 1 from ${aliasedFrom(d)} where ${d.workflowId} = ${workflowId} and ${d.versionId} = ${versionId} and (${liveOnItsAccount(d, newer)} or ${onItsWay(d)}))`,
          ),
        )
        .returning({ version: t.version })
    // On Postgres a deploy's record holds the workflow's row for its unit:
    // holding it here too makes the two take turns, so this delete's "no
    // deploy on its way" reads the record that got there first.
    const results = await atomicallyReturning<{ version: number }>(this.db, (tx) => [
      ...(this.dialect === 'pg'
        ? [tx.select({ id: w.id }).from(w).where(eq(w.id, workflowId)).for('no key update')]
        : []),
      remove(tx),
    ])
    const rows = results[results.length - 1] ?? []
    return rows[0]?.version ?? null
  }
}

/** The outer statement's version number, named outright so a subquery over the same table reads the outer row. */
const OUTER_VERSION = sql.raw('"workflow_versions"."version"')
