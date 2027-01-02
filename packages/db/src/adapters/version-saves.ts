import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import { isForeignKeyViolation, isUniqueViolation } from '../db-errors.js'
import type {
  VersionSave,
  VersionSaveOutcome,
  WorkflowFileSwap,
  WorkflowVersion,
} from '../types.js'
import type { AssistantUndoAdapter } from './assistant-undo.js'
import { atomicallyReturning } from './atomic.js'
import { boundFields } from './insert-where.js'
import { aliasedFrom, type Dialect } from './json-array.js'
import type { LibraryUsagesAdapter } from './library-usages.js'
import type { VersionsAdapter } from './versions.js'
import type { WorkflowFilesAdapter } from './workflow-files.js'
import { workflowCallStatements, type WorkflowCallTables } from './workflow-calls.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * How often a save is tried again after losing a race: a version numbered in
 * SQL losing its number to another writer, or a workflow it calls deleted
 * between the call rows' read and their foreign-key check (Postgres).
 */
const SAVE_ATTEMPTS = 3

/**
 * A save of a workflow's version with everything that follows it — the
 * current-version pointer, the project files it seeds, swaps or replaces,
 * the library usage rows and the call rows — as one unit: all of it is
 * stored, or none.
 *
 * A unit cannot branch on what an earlier statement did (D1 runs it as one
 * batch), so every statement after the version write carries its own check
 * that the version is the one this save means: still the workflow's newest
 * and, where the save wrote or kept a text, still holding that text. A save
 * that lost its race therefore changes nothing at all. On Postgres the unit
 * first holds the workflow's row, so one workflow's saves run one after the
 * other and each statement's check sees the same state.
 */
export class VersionSavesAdapter {
  constructor(
    private db: AnyTable,
    private t: {
      workflowVersions: AnyTable
      workflows: AnyTable
      workflowFiles: AnyTable
    },
    private calls: WorkflowCallTables,
    private versions: VersionsAdapter,
    private files: WorkflowFilesAdapter,
    private usages: LibraryUsagesAdapter,
    private dialect: Dialect,
    private undo: AssistantUndoAdapter,
  ) {}

  async save(save: VersionSave): Promise<VersionSaveOutcome> {
    const numbered = save.write.as === 'new' && save.write.version === undefined
    const calls = (save.calls?.length ?? 0) > 0
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.run(save)
      } catch (err) {
        if (attempt >= SAVE_ATTEMPTS) throw err
        // Two writers read the same highest number: the loser takes the next.
        if (numbered && isUniqueViolation(err)) continue
        // A called workflow went while the unit ran: tried again, it is no target.
        if (calls && isForeignKeyViolation(err)) continue
        throw err
      }
    }
  }

  private async run(save: VersionSave): Promise<VersionSaveOutcome> {
    const now = new Date().toISOString()
    // What each statement of the unit is; the same on every call of `build`.
    let kinds: StatementKind[] = []
    const keptId = crypto.randomUUID()
    const results = await atomicallyReturning<Record<string, unknown>>(this.db, (tx) => {
      const statements = this.withDraftKept(tx, save, keptId, this.statements(tx, save, now))
      kinds = statements.map((statement) => statement.kind)
      return statements.map((statement) => statement.query)
    })
    const rowsOf = (kind: StatementKind) =>
      results.filter((_rows, index) => kinds[index] === kind).flat()
    return {
      version: this.versionWritten(save, now, rowsOf('version')[0]),
      filesWritten: rowsOf('file').length,
    }
  }

  /** A save by the Assistant, with the draft it replaces kept around it: after the row is held. */
  private withDraftKept(
    tx: AnyTable,
    save: VersionSave,
    keptId: string,
    statements: Statement[],
  ): Statement[] {
    if (!save.keptFor) return statements
    const { before, after } = this.undo.keeper(tx, save.keptFor, save.workflowId, keptId)
    const kept = (query: unknown): Statement => ({ kind: 'kept', query })
    const held = statements[0]?.kind === 'hold' ? 1 : 0
    return [
      ...statements.slice(0, held),
      ...before.map(kept),
      ...statements.slice(held),
      ...after.map(kept),
    ]
  }

  /** The version row as this save left it; null when its write matched nothing, or it wrote none. */
  private versionWritten(
    save: VersionSave,
    now: string,
    written: Record<string, unknown> | undefined,
  ): WorkflowVersion | null {
    const { write } = save
    if (!written || write.as === 'kept') return null
    if (write.as === 'new') {
      return {
        ...this.versions.newRow({ ...write, workflowId: save.workflowId }, now),
        version: written['version'] as number,
      }
    }
    return {
      ...write.latest,
      ir: write.ir,
      createdBy: write.createdBy,
      createdAt: written['createdAt'] as string,
      locked: written['locked'] as number,
    }
  }

  private statements(tx: AnyTable, save: VersionSave, now: string): Statement[] {
    const { write, workflowId } = save
    const { workflows: w, workflowFiles: f } = this.t
    const out: Statement[] = []
    if (this.dialect === 'pg') {
      // `no key update`: it makes the next save of this workflow wait, not the
      // inserts whose foreign key reads the row.
      out.push({
        kind: 'hold',
        query: tx.select({ id: w.id }).from(w).where(eq(w.id, workflowId)).for('no key update'),
      })
    }

    if (write.as === 'new') {
      // A row that follows one a save may still write over is inserted only
      // while that one is the newest and holds the text read. Every later
      // statement then checks that the row was made. Without `after`, nothing
      // after the insert needs a check: the unit holds it or fails whole.
      const after = write.after ? this.holds(write.after.id, write.after.ir) : undefined
      const made = after ? this.made(write.id) : undefined
      const ifMade = made
        ? sql`exists (select 1 from ${aliasedFrom(made.from)} where ${made.condition})`
        : undefined
      if (made && save.files) throw new Error('A guarded new version cannot replace the files')
      out.push({
        kind: 'version',
        query: this.versions.insertQuery(tx, { ...write, workflowId }, now, after),
      })
      out.push({
        kind: 'pointer',
        query: this.versions.advanceCurrentQuery(tx, workflowId, write.id, now, ifMade),
      })
      if (made) {
        for (const row of this.files.rowsToStore(save.seeds ?? [], now)) {
          out.push({
            kind: 'file',
            query: tx
              .insert(f)
              .select(tx.select(boundFields(f, row)).from(made.from).where(made.condition))
              .onConflictDoNothing({ target: [f.workflowId, f.path] })
              .returning({ id: f.id }),
          })
        }
        for (const swap of save.swaps ?? []) {
          out.push(this.swapStatement(tx, workflowId, swap, now, ifMade))
        }
        if (save.uses) {
          for (const query of this.usages.rewriteWorkflowStatements(
            tx,
            { workflowId, ...save.uses },
            now,
            ifMade,
          )) {
            out.push({ kind: 'uses', query })
          }
        }
        if (save.calls) {
          for (const query of workflowCallStatements(
            tx,
            this.calls,
            this.dialect,
            workflowId,
            save.calls,
            ifMade,
          )) {
            out.push({ kind: 'calls', query })
          }
        }
        return out
      }
      if (save.files) {
        out.push({
          kind: 'cleared',
          query: tx.delete(f).where(eq(f.workflowId, workflowId)).returning({ id: f.id }),
        })
        for (const query of this.files.upsertStatements(tx, save.files, now)) {
          out.push({ kind: 'file', query })
        }
      }
      for (const query of this.files.createIfAbsentStatements(tx, save.seeds ?? [], now)) {
        out.push({ kind: 'file', query })
      }
      for (const swap of save.swaps ?? []) out.push(this.swapStatement(tx, workflowId, swap, now))
      if (save.uses) {
        for (const query of this.usages.rewriteWorkflowStatements(
          tx,
          { workflowId, ...save.uses },
          now,
        )) {
          out.push({ kind: 'uses', query })
        }
      }
      if (save.calls) {
        for (const query of workflowCallStatements(
          tx,
          this.calls,
          this.dialect,
          workflowId,
          save.calls,
        )) {
          out.push({ kind: 'calls', query })
        }
      }
      return out
    }

    if (write.as === 'over') {
      out.push({
        kind: 'version',
        query: this.versions.saveOverQuery(tx, write.latest, {
          ir: write.ir,
          createdBy: write.createdBy,
          createdAt: now,
        }),
      })
    }
    // What every later statement checks: the version still holds the text this save wrote or kept.
    const held = this.holds(write.latest.id, write.as === 'over' ? write.ir : write.latest.ir)
    const stillHeld = sql`exists (select 1 from ${aliasedFrom(held.from)} where ${held.condition})`
    for (const row of this.files.rowsToStore(save.seeds ?? [], now)) {
      // One guarded INSERT … SELECT per file: a stored path keeps its content.
      out.push({
        kind: 'file',
        query: tx
          .insert(f)
          .select(tx.select(boundFields(f, row)).from(held.from).where(held.condition))
          .onConflictDoNothing({ target: [f.workflowId, f.path] })
          .returning({ id: f.id }),
      })
    }
    for (const swap of save.swaps ?? []) {
      out.push(this.swapStatement(tx, workflowId, swap, now, stillHeld))
    }
    if (save.uses) {
      for (const query of this.usages.rewriteWorkflowStatements(
        tx,
        { workflowId, ...save.uses },
        now,
        stillHeld,
      )) {
        out.push({ kind: 'uses', query })
      }
    }
    if (save.calls) {
      for (const query of workflowCallStatements(
        tx,
        this.calls,
        this.dialect,
        workflowId,
        save.calls,
        stillHeld,
      )) {
        out.push({ kind: 'calls', query })
      }
    }
    return out
  }

  /** A stored file replaced or removed, only while it still has the hash the save read. */
  private swapStatement(
    tx: AnyTable,
    workflowId: string,
    swap: WorkflowFileSwap,
    now: string,
    onlyIf?: SQL,
  ): Statement {
    const f = this.t.workflowFiles
    const stored = and(
      eq(f.workflowId, workflowId),
      eq(f.path, swap.path),
      eq(f.hash, swap.expectedHash),
      onlyIf,
    )
    return {
      kind: 'file',
      query: swap.file
        ? tx
            .update(f)
            .set({
              source: swap.file.source,
              hash: swap.file.hash,
              size: swap.file.size,
              updatedAt: now,
            })
            .where(stored)
            .returning({ id: f.id })
        : tx.delete(f).where(stored).returning({ id: f.id }),
    }
  }

  /** "Version `id` exists": the row a guarded insert made, or no row. */
  private made(id: string): { from: AnyTable; condition: SQL } {
    const mine = aliasedTable(this.t.workflowVersions, 'svw')
    return { from: mine, condition: sql`${mine.id} = ${id}` }
  }

  /**
   * "Version `id` is the workflow's newest, and (with `ir`) holds that text":
   * a row of `from` matching `condition`, at most one.
   */
  private holds(id: string, ir: string | undefined): { from: AnyTable; condition: SQL } {
    const mine = aliasedTable(this.t.workflowVersions, 'svm')
    const newer = aliasedTable(this.t.workflowVersions, 'svn')
    const sameText = ir === undefined ? sql`` : sql` and ${mine.ir} = ${ir}`
    return {
      from: mine,
      condition: sql`${mine.id} = ${id}${sameText} and not exists (select 1 from ${aliasedFrom(newer)} where ${newer.workflowId} = ${mine.workflowId} and ${newer.version} > ${mine.version})`,
    }
  }
}

type StatementKind = 'hold' | 'version' | 'pointer' | 'cleared' | 'file' | 'uses' | 'calls' | 'kept'

interface Statement {
  kind: StatementKind
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a built drizzle query, run by the unit
  query: any
}
