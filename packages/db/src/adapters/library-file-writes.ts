import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type { LibraryFileRemoval, LibraryFileSummary, LibraryFileWrite } from '../library-types.js'
import { atomicallyReturning } from './atomic.js'
import { boundFields } from './insert-where.js'
import { aliasedFrom, type Dialect } from './json-array.js'
import type { LibraryTables } from './library-fields.js'
import type { LibraryUsagesAdapter } from './library-usages.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

/**
 * A write to a library item's working copy with what must follow it, as one
 * unit. The item's caps and the read-only rule of a published folder ride in
 * the write's own statement, so two writers cannot pass them together, and
 * the usage rows for what the file imports are stored with the file, so the
 * delete guard never trails the code. On Postgres the unit first holds the
 * item's row: one item's writes run one after the other, and each statement
 * judges its conditions on what the one before left.
 */
export class LibraryFileWritesAdapter {
  constructor(
    private db: AnyDb,
    private t: LibraryTables,
    private usages: LibraryUsagesAdapter,
    private dialect: Dialect,
  ) {}

  /** The file as stored; null when a precondition, a cap or the folder rule refused it. */
  async write(write: LibraryFileWrite): Promise<LibraryFileSummary | null> {
    const now = new Date().toISOString()
    const { itemId, path, hash } = write.file
    const results = await atomicallyReturning<LibraryFileSummary>(this.db, (tx) => [
      ...this.hold(tx, itemId),
      this.writeStatement(tx, write, now),
      ...(write.imports
        ? this.usages.fileImportStatements(
            tx,
            itemId,
            write.imports,
            now,
            this.stored(path, hash, itemId),
          )
        : []),
    ])
    return results[this.dialect === 'pg' ? 1 : 0]?.[0] ?? null
  }

  /** True when the file was removed; with `expectedHash` only if it still matched. */
  async remove(removal: LibraryFileRemoval): Promise<boolean> {
    const f = this.t.libraryItemFiles
    const { itemId, path, expectedHash } = removal
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      ...this.hold(tx, itemId),
      tx
        .delete(f)
        .where(
          and(
            eq(f.itemId, itemId),
            eq(f.path, path),
            ...(expectedHash !== undefined ? [eq(f.hash, expectedHash)] : []),
          ),
        )
        .returning({ id: f.id }),
      // Judged on what the delete left: a delete that removed nothing leaves the file's imports in place.
      ...(removal.imports
        ? [this.usages.dropUnusedItemSlugsStatement(tx, itemId, removal.imports)]
        : []),
    ])
    return (results[this.dialect === 'pg' ? 1 : 0]?.length ?? 0) > 0
  }

  /** Holds the item's row on Postgres; SQLite and D1 already run one write at a time. */
  private hold(tx: AnyDb, itemId: string): unknown[] {
    if (this.dialect !== 'pg') return []
    const i = this.t.libraryItems
    // `no key update`: the next write to this item waits, not the inserts whose foreign key reads the row.
    return [tx.select({ id: i.id }).from(i).where(eq(i.id, itemId)).for('no key update')]
  }

  /** "The file at `path` holds `hash`": the write landed. */
  private stored(path: string, hash: string, itemId: string): SQL {
    const f = aliasedTable(this.t.libraryItemFiles, 'lfs')
    return sql`exists (select 1 from ${aliasedFrom(f)} where ${f.itemId} = ${itemId} and ${f.path} = ${path} and ${f.hash} = ${hash})`
  }

  private writeStatement(tx: AnyDb, write: LibraryFileWrite, now: string): unknown {
    const f = this.t.libraryItemFiles
    const i = this.t.libraryItems
    const { file, mode, limits } = write
    const others = aliasedTable(f, 'lfo')
    const published = aliasedTable(this.t.libraryVersions, 'lfp')
    // The file's own row is left out of both counts: replacing it frees what it held.
    const elsewhere = sql`${others.itemId} = ${file.itemId} and ${others.path} <> ${file.path}`
    const allowed = and(
      sql`(select count(*) from ${aliasedFrom(others)} where ${elsewhere}) < ${limits.maxFiles}`,
      sql`(select coalesce(sum(${others.size}), 0) from ${aliasedFrom(others)} where ${elsewhere}) + ${file.size} <= ${limits.maxTotalBytes}`,
      ...(write.versionFolder
        ? [
            sql`not exists (select 1 from ${aliasedFrom(published)} where ${published.itemId} = ${file.itemId} and ${published.version} = ${write.versionFolder})`,
          ]
        : []),
    )!
    const summary = {
      id: f.id,
      itemId: f.itemId,
      path: f.path,
      hash: f.hash,
      size: f.size,
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    }
    if (mode !== 'create' && mode !== 'put') {
      return tx
        .update(f)
        .set({ source: file.source, hash: file.hash, size: file.size, updatedAt: now })
        .where(
          and(
            eq(f.itemId, file.itemId),
            eq(f.path, file.path),
            ...(mode.replace !== '*' ? [eq(f.hash, mode.replace)] : []),
            allowed,
          ),
        )
        .returning(summary)
    }
    const row = { ...file, createdAt: now, updatedAt: now }
    const insert = tx.insert(f).select(
      tx
        .select(boundFields(f, row))
        .from(i)
        .where(and(eq(i.id, file.itemId), allowed)),
    )
    const target = [f.itemId, f.path]
    return (
      mode === 'create'
        ? insert.onConflictDoNothing({ target })
        : insert.onConflictDoUpdate({
            target,
            set: {
              source: sql`excluded.source`,
              hash: sql`excluded.hash`,
              size: sql`excluded.size`,
              updatedAt: sql`excluded.updated_at`,
            },
          })
    ).returning(summary)
  }
}
