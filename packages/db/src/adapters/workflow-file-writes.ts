import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type {
  HandlerConversionWrite,
  WorkflowFileRemoval,
  WorkflowFileSummary,
  WorkflowFileWrite,
} from '../types.js'
import type { AssistantUndoAdapter, DraftKeeper } from './assistant-undo.js'
import { atomicallyReturning } from './atomic.js'
import { boundFields, insertWhereQuery } from './insert-where.js'
import { aliasedFrom, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

interface Tables {
  workflows: AnyDb
  workflowFiles: AnyDb
  deploymentConfigs: AnyDb
}

/**
 * A write to a workflow's project files with what belongs to it, as one
 * unit. The project's caps ride in the write's own statement, so two writers
 * cannot pass them together; a delete clears the workflow setting the file
 * stood in for with the file; and a handler conversion writes its modules,
 * the folded deploy settings and the removal of the annotation file
 * together, or none of them. On Postgres every unit first holds the
 * workflow's row, as a version save does: one workflow's writes run one
 * after the other, and each statement judges its conditions on what the one
 * before left.
 */
export class WorkflowFileWritesAdapter {
  constructor(
    private db: AnyDb,
    private t: Tables,
    private dialect: Dialect,
    private undo: AssistantUndoAdapter,
  ) {}

  /** The file as stored; null when a precondition or a cap refused it. */
  async write(write: WorkflowFileWrite): Promise<WorkflowFileSummary | null> {
    const now = new Date().toISOString()
    const { workflowId } = write.file
    const keptId = crypto.randomUUID()
    let at = 0
    const results = await atomicallyReturning<WorkflowFileSummary>(this.db, (tx) => {
      const kept = this.keeper(tx, write.keptFor, workflowId, keptId)
      const first = [...this.hold(tx, workflowId), ...kept.before]
      at = first.length
      return [...first, this.writeStatement(tx, write, now), ...kept.after]
    })
    return results[at]?.[0] ?? null
  }

  /**
   * True when the file was removed; with `expectedHash` only if it still
   * matched. `retire` clears those workflow columns in the same unit, and
   * only when the delete that follows removes the file.
   */
  async remove(removal: WorkflowFileRemoval): Promise<boolean> {
    const { workflows: w, workflowFiles: f } = this.t
    const { workflowId, path, expectedHash, retire } = removal
    const now = new Date().toISOString()
    const keptId = crypto.randomUUID()
    let afterwards = 0
    const statements = (tx: AnyDb, kept: DraftKeeper) => [
      ...this.hold(tx, workflowId),
      ...kept.before,
      ...(retire && Object.keys(retire).length > 0
        ? [
            tx
              .update(w)
              // Named columns, never the caller's object: a removal clears these two at most.
              .set({
                triggerCode: retire.triggerCode,
                dependencies: retire.dependencies,
                updatedAt: now,
              })
              .where(and(eq(w.id, workflowId), this.stored(workflowId, path, expectedHash)))
              .returning({ id: w.id }),
          ]
        : []),
      tx
        .delete(f)
        .where(
          and(
            eq(f.workflowId, workflowId),
            eq(f.path, path),
            ...(expectedHash !== undefined ? [eq(f.hash, expectedHash)] : []),
          ),
        )
        .returning({ id: f.id }),
      ...kept.after,
    ]
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => {
      const kept = this.keeper(tx, removal.keptFor, workflowId, keptId)
      afterwards = kept.after.length
      return statements(tx, kept)
    })
    return (results.at(-1 - afterwards)?.length ?? 0) > 0
  }

  /** What keeps the draft for the Assistant's turn that writes; nothing for anyone else. */
  private keeper(
    tx: AnyDb,
    turnId: string | undefined,
    workflowId: string,
    keptId: string,
  ): DraftKeeper {
    return turnId ? this.undo.keeper(tx, turnId, workflowId, keptId) : { before: [], after: [] }
  }

  /**
   * Writes a handler conversion: the modules, the deploy settings it folded
   * its declarations into, and the removal of the file it replaces. With
   * `replaces`, every statement runs only while that file still holds the
   * hash the conversion read, so a file edited meanwhile leaves the project
   * exactly as it was: null then. Otherwise the modules as stored.
   */
  async convertHandlers(data: HandlerConversionWrite): Promise<WorkflowFileSummary[] | null> {
    const { workflows: w, workflowFiles: f, deploymentConfigs: d } = this.t
    const { workflowId, replaces } = data
    const seeds = data.seeds ?? []
    const now = new Date().toISOString()
    const unchanged = replaces ? this.stored(workflowId, replaces.path, replaces.hash) : undefined
    const results = await atomicallyReturning<WorkflowFileSummary>(this.db, (tx) => [
      ...this.hold(tx, workflowId),
      ...data.configs.map((config) =>
        tx
          .update(d)
          .set({ config: config.config, updatedAt: now })
          .where(and(eq(d.id, config.id), eq(d.workflowId, workflowId), unchanged))
          .returning({ id: d.id }),
      ),
      ...seeds.map((seed) =>
        insertWhereQuery(
          tx,
          d,
          { ...seed, workflowId, updatedAt: now },
          w,
          and(eq(w.id, workflowId), unchanged)!,
          { skipExisting: true },
        ),
      ),
      ...data.files.map((file) =>
        tx
          .insert(f)
          .select(
            tx
              .select(boundFields(f, { ...file, createdAt: now, updatedAt: now }))
              .from(w)
              .where(and(eq(w.id, workflowId), unchanged)),
          )
          .onConflictDoUpdate({ target: [f.workflowId, f.path], set: this.replaced() })
          .returning(this.summary()),
      ),
      // Last: the statements above are judged on the file still being there.
      ...(replaces
        ? [
            tx
              .delete(f)
              .where(
                and(
                  eq(f.workflowId, workflowId),
                  eq(f.path, replaces.path),
                  eq(f.hash, replaces.hash),
                ),
              )
              .returning({ id: f.id }),
          ]
        : []),
    ])
    if (replaces && (results.at(-1)?.length ?? 0) === 0) return null
    const first = (this.dialect === 'pg' ? 1 : 0) + data.configs.length + seeds.length
    return results.slice(first, first + data.files.length).flat()
  }

  /** Holds the workflow's row on Postgres; SQLite and D1 already run one write at a time. */
  private hold(tx: AnyDb, workflowId: string): unknown[] {
    if (this.dialect !== 'pg') return []
    const w = this.t.workflows
    // `no key update`: the next unit waits, not the inserts whose foreign key reads the row.
    return [tx.select({ id: w.id }).from(w).where(eq(w.id, workflowId)).for('no key update')]
  }

  /** "The workflow has a file at `path`" — holding `hash`, when one is given. */
  private stored(workflowId: string, path: string, hash?: string): SQL {
    const f = aliasedTable(this.t.workflowFiles, 'wfs')
    const matches = hash === undefined ? sql`` : sql` and ${f.hash} = ${hash}`
    return sql`exists (select 1 from ${aliasedFrom(f)} where ${f.workflowId} = ${workflowId} and ${f.path} = ${path}${matches})`
  }

  private summary() {
    const f = this.t.workflowFiles
    return {
      id: f.id,
      workflowId: f.workflowId,
      path: f.path,
      hash: f.hash,
      size: f.size,
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    }
  }

  // A stored row keeps its id and createdAt; the rest is the incoming write.
  private replaced() {
    return {
      source: sql`excluded.source`,
      hash: sql`excluded.hash`,
      size: sql`excluded.size`,
      updatedAt: sql`excluded.updated_at`,
    }
  }

  private writeStatement(tx: AnyDb, write: WorkflowFileWrite, now: string): unknown {
    const { workflows: w, workflowFiles: f } = this.t
    const { file, mode, limits } = write
    const others = aliasedTable(f, 'wfo')
    // The file's own row is left out of both counts: replacing it frees what it held.
    const elsewhere = sql`${others.workflowId} = ${file.workflowId} and ${others.path} <> ${file.path}`
    // The count stops a new file only: a stored one is replaced where it is.
    const room = sql`((select count(*) from ${aliasedFrom(others)} where ${elsewhere}) < ${limits.maxFiles} or exists (select 1 from ${aliasedFrom(others)} where ${others.workflowId} = ${file.workflowId} and ${others.path} = ${file.path}))`
    const allowed = sql`(select coalesce(sum(${others.size}), 0) from ${aliasedFrom(others)} where ${elsewhere}) + ${file.size} <= ${limits.maxTotalBytes}`
    if (mode !== 'create' && mode !== 'put') {
      return tx
        .update(f)
        .set({ source: file.source, hash: file.hash, size: file.size, updatedAt: now })
        .where(
          and(
            eq(f.workflowId, file.workflowId),
            eq(f.path, file.path),
            ...(mode.replace !== '*' ? [eq(f.hash, mode.replace)] : []),
            allowed,
          ),
        )
        .returning(this.summary())
    }
    const insert = tx.insert(f).select(
      tx
        .select(boundFields(f, { ...file, createdAt: now, updatedAt: now }))
        .from(w)
        .where(and(eq(w.id, file.workflowId), room, allowed)),
    )
    const target = [f.workflowId, f.path]
    return (
      mode === 'create'
        ? insert.onConflictDoNothing({ target })
        : insert.onConflictDoUpdate({ target, set: this.replaced() })
    ).returning(this.summary())
  }
}
