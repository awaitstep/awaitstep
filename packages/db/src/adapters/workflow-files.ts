import { eq, and, asc, inArray, sql } from 'drizzle-orm'
import type { UpsertWorkflowFileData, WorkflowFile, WorkflowFileSummary } from '../types.js'
import { atomicallyReturning } from './atomic.js'
import { chunked, rowsPerInsert } from './statement-params.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * Project-owned files. Rows are scoped by workflowId only — the route layer
 * has already resolved the workflow inside the caller's project, so no
 * second ownership lookup is needed here.
 */
export class WorkflowFilesAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
  ) {}

  async listByWorkflow(workflowId: string): Promise<WorkflowFile[]> {
    return this.db
      .select()
      .from(this.table)
      .where(eq(this.table.workflowId, workflowId))
      .orderBy(asc(this.table.path))
  }

  /**
   * The paths of the workflow's files inside one folder (`handlers/`), and
   * nothing else about them: what a reader that only needs file names asks.
   * Matched by the leading characters, exactly, on every dialect.
   */
  async listPathsUnder(workflowId: string, folder: string): Promise<{ path: string }[]> {
    return this.db
      .select({ path: this.table.path })
      .from(this.table)
      .where(
        and(
          eq(this.table.workflowId, workflowId),
          sql`substr(${this.table.path}, 1, ${folder.length}) = ${folder}`,
        ),
      )
      .orderBy(asc(this.table.path))
  }

  /** The text of those of `paths` the workflow has, and nothing else about them. */
  async listSources(
    workflowId: string,
    paths: readonly string[],
  ): Promise<{ path: string; source: string }[]> {
    if (paths.length === 0) return []
    return this.db
      .select({ path: this.table.path, source: this.table.source })
      .from(this.table)
      .where(and(eq(this.table.workflowId, workflowId), inArray(this.table.path, [...paths])))
  }

  /** Every file's metadata, no text — a listing must not pull 2 MB of source. */
  async listSummariesByWorkflow(workflowId: string): Promise<WorkflowFileSummary[]> {
    return this.db
      .select({
        id: this.table.id,
        workflowId: this.table.workflowId,
        path: this.table.path,
        hash: this.table.hash,
        size: this.table.size,
        createdAt: this.table.createdAt,
        updatedAt: this.table.updatedAt,
      })
      .from(this.table)
      .where(eq(this.table.workflowId, workflowId))
      .orderBy(asc(this.table.path))
  }

  async getByPath(workflowId: string, path: string): Promise<WorkflowFile | null> {
    const rows = await this.db
      .select()
      .from(this.table)
      .where(and(eq(this.table.workflowId, workflowId), eq(this.table.path, path)))
      .limit(1)
    return rows[0] ?? null
  }

  /** The stored file's content hash alone: telling "gone" from "changed" needs no text. */
  async getHash(workflowId: string, path: string): Promise<string | null> {
    const rows = await this.db
      .select({ hash: this.table.hash })
      .from(this.table)
      .where(and(eq(this.table.workflowId, workflowId), eq(this.table.path, path)))
      .limit(1)
    return (rows[0]?.hash as string | undefined) ?? null
  }

  /**
   * Create-or-replace on the (workflowId, path) identity, as one unit: stored
   * ids and createdAt survive conflicts, everything else is the incoming
   * write. A few rows per statement — D1 binds at most 100 parameters.
   */
  async upsertMany(rows: UpsertWorkflowFileData[]): Promise<WorkflowFile[]> {
    if (rows.length === 0) return []
    const results = await atomicallyReturning<WorkflowFile>(this.db, (tx) =>
      this.upsertStatements(tx, rows),
    )
    return results.flat()
  }

  /**
   * The rows as stored, one per path with the last one winning: a path twice
   * in one statement is an error on Postgres, and across chunks it would
   * come back twice.
   */
  rowsToStore(rows: UpsertWorkflowFileData[], now: string): WorkflowFile[] {
    const byPath = new Map(rows.map((data) => [`${data.workflowId}\u0000${data.path}`, data]))
    return [...byPath.values()].map((data) => ({
      id: data.id,
      workflowId: data.workflowId,
      path: data.path,
      source: data.source,
      hash: data.hash,
      size: data.size,
      createdAt: now,
      updatedAt: now,
    }))
  }

  /** Create-or-replace statements for `rows`, not yet run; each answers the rows it wrote. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  upsertStatements(tx: any, rows: UpsertWorkflowFileData[], now = new Date().toISOString()) {
    return chunked(this.rowsToStore(rows, now), rowsPerInsert(this.table)).map((some) =>
      tx
        .insert(this.table)
        .values(some)
        .onConflictDoUpdate({
          target: [this.table.workflowId, this.table.path],
          set: {
            source: sql`excluded.source`,
            hash: sql`excluded.hash`,
            size: sql`excluded.size`,
            updatedAt: sql`excluded.updated_at`,
          },
        })
        .returning(),
    )
  }

  async upsert(data: UpsertWorkflowFileData): Promise<WorkflowFile> {
    const [row] = await this.upsertMany([data])
    return row!
  }

  /**
   * Insert-only statements for a set, not yet run: paths already stored are
   * left as they are (a writer who got there first wins), the rest are
   * created. Each answers the ids it wrote. A few rows per statement, as
   * `upsertMany`.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createIfAbsentStatements(tx: any, rows: UpsertWorkflowFileData[], now: string) {
    return chunked(this.rowsToStore(rows, now), rowsPerInsert(this.table)).map((some) =>
      tx
        .insert(this.table)
        .values(some)
        .onConflictDoNothing({ target: [this.table.workflowId, this.table.path] })
        .returning({ id: this.table.id }),
    )
  }
}
