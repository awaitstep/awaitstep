import { aliasedTable, eq, sql, type SQL } from 'drizzle-orm'
import type {
  LibraryConsumerPlace,
  LibraryConsumers,
  LibraryImportChange,
  LibraryImportConvention,
  LibraryResolvedModule,
  LibraryUsages,
  LibraryUses,
  WorkflowLibraryUses,
} from '../library-types.js'
import { atomically } from './atomic.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  jsonArrayOf,
  nestedJson,
  readJsonArray,
  type Dialect,
} from './json-array.js'
import type { LibraryFields, LibraryTables } from './library-fields.js'
import { liveOnItsAccount } from './live-deployment.js'
import type { RoleFields } from './role-fields.js'
import { boundFields, insertWhereQuery } from './insert-where.js'
import { chunked, rowsPerInsert } from './statement-params.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

/** What can follow a module's slug in an import specifier: a closing quote, or a subpath's slash. */
const SPECIFIER_ENDS = ["'", '"', '`', '/']

/**
 * Who uses which library item. A consumer's rows are the slugs its code
 * imports (and, from L3, the custom nodes a workflow places), rewritten
 * whole whenever they may have changed. Which item a slug means is decided
 * when the rows are read, the way a deploy resolves it; a consumer's
 * delete cascades its rows away.
 */
export class LibraryUsagesAdapter {
  constructor(
    private db: AnyDb,
    private t: LibraryTables,
    private fields: LibraryFields,
    private roles: RoleFields,
    private dialect: Dialect,
  ) {}

  /**
   * The statements that make `slugs` the item's whole set of imports, not
   * yet run. With `onlyIf` (a row of `from` that must exist, such as the
   * version a publish inserts in the same unit) nothing changes unless it does.
   */
  rewriteStatements(
    tx: AnyDb,
    place: LibraryConsumerPlace,
    slugs: string[],
    onlyIf?: { from: AnyDb; condition: SQL },
  ): unknown[] {
    const u = this.t.libraryUsages
    const statements: unknown[] = [
      tx
        .delete(u)
        .where(
          onlyIf
            ? sql`${u.consumerItemId} = ${place.itemId} and exists (select 1 from ${onlyIf.from} where ${onlyIf.condition})`
            : eq(u.consumerItemId, place.itemId),
        )
        .returning({ id: u.id }),
    ]
    const now = new Date().toISOString()
    // One row per slug, so the id is the pair: a rewrite never races itself into duplicates.
    const rows = [...new Set(slugs)].map((slug) => ({
      id: `${place.itemId}:${slug}`,
      workflowId: null,
      consumerItemId: place.itemId,
      slug,
      nodeId: null,
      createdAt: now,
    }))
    if (onlyIf) {
      for (const row of rows) {
        statements.push(
          insertWhereQuery(tx, u, row, onlyIf.from, onlyIf.condition, { skipExisting: true }),
        )
      }
    } else {
      for (const some of chunked(rows, rowsPerInsert(u))) {
        statements.push(tx.insert(u).values(some).onConflictDoNothing().returning({ id: u.id }))
      }
    }
    return statements
  }

  /**
   * What a write to one of the item's code files does to its usage rows, not
   * yet run: rows for the slugs the file now imports (only if `landed`, the
   * write's own check, holds), and — when it stopped importing some — the
   * removal of those nothing of the item imports any longer.
   */
  fileImportStatements(
    tx: AnyDb,
    itemId: string,
    change: LibraryImportChange,
    now: string,
    landed: SQL,
  ): unknown[] {
    const u = this.t.libraryUsages
    const statements: unknown[] = []
    const added = [...new Set(change.added)]
    if (added.length > 0) {
      const listed =
        this.dialect === 'pg'
          ? sql`json_array_elements_text(${JSON.stringify(added)}::json) as listed(value)`
          : sql`json_each(${JSON.stringify(added)}) as listed`
      const fields = {
        ...boundFields(u, {
          id: null,
          workflowId: null,
          consumerItemId: itemId,
          slug: null,
          nodeId: null,
          createdAt: now,
        }),
        // One row per slug, so the id is the pair: two writers never store it twice.
        id: sql`${itemId} || ':' || listed.value`,
        slug: sql`listed.value`,
      }
      statements.push(
        tx
          .insert(u)
          .select(tx.select(fields).from(listed).where(landed))
          .onConflictDoNothing()
          .returning({ id: u.id }),
      )
    }
    if (change.removed === null) {
      statements.push(this.dropUnusedItemSlugsStatement(tx, itemId, change))
    } else if (change.removed.length > 0) {
      statements.push(this.dropUnusedItemSlugsStatement(tx, itemId, change, change.removed))
    }
    return statements
  }

  /**
   * Removes the item's usage rows that nothing of it imports any longer, not
   * yet run. "Imports" is judged in the statement, on the rows as they are
   * when it runs — never on a list read earlier: a slug stays while any code
   * file of the working copy names its specifier, or any kept version lists
   * it. With `among`, only those slugs are considered; with `onlyIf`, nothing
   * goes unless it holds.
   */
  dropUnusedItemSlugsStatement(
    tx: AnyDb,
    itemId: string,
    convention: LibraryImportConvention,
    among?: string[],
    onlyIf?: SQL,
  ): unknown {
    const u = this.t.libraryUsages
    const f = aliasedTable(this.t.libraryItemFiles, 'luf')
    const v = aliasedTable(this.t.libraryVersions, 'luv')
    const specifier = sql`${convention.importPrefix} || ${u.slug}`
    // A specifier ends at its closing quote or at a subpath's slash, so a
    // longer slug that starts the same way is never taken for this one.
    const named = sql.join(
      SPECIFIER_ENDS.map((end) =>
        this.dialect === 'pg'
          ? sql`strpos(${f.source}, ${specifier} || ${end}) > 0`
          : sql`instr(${f.source}, ${specifier} || ${end}) > 0`,
      ),
      sql` or `,
    )
    const isCode = sql.join(
      convention.codeExtensions.map((extension) => sql`lower(${f.path}) like ${`%.${extension}`}`),
      sql` or `,
    )
    const listed =
      this.dialect === 'pg'
        ? sql`(select json_array_elements_text(${v.imports}::json))`
        : sql`(select value from json_each(${v.imports}))`
    const only = among ? sql` and ${u.slug} in ${idList(this.dialect, [...new Set(among)])}` : sql``
    return tx
      .delete(u)
      .where(
        sql`${u.consumerItemId} = ${itemId} and ${u.slug} is not null${only}${onlyIf ? sql` and ${onlyIf}` : sql``} and not exists (select 1 from ${aliasedFrom(f)} where ${f.itemId} = ${itemId} and (${isCode}) and (${named})) and not exists (select 1 from ${aliasedFrom(v)} where ${v.itemId} = ${itemId} and ${u.slug} in ${listed})`,
      )
      .returning({ id: u.id })
  }

  async rewrite(place: LibraryConsumerPlace, slugs: string[]): Promise<void> {
    await atomically(this.db, (tx) => this.rewriteStatements(tx, place, slugs))
  }

  /**
   * The statements that make `uses` the workflow's whole set of rows, not
   * yet run; a save runs them in the unit that writes the version they
   * describe. With `onlyIf` (the save's check that its version is still the
   * one it means) nothing changes unless it holds, so a save that lost its
   * race leaves the rows to the save that won. Module slugs are stored as
   * written (resolved when read), all in one statement from one bound list;
   * a custom node only when it is in the workflow's reach — its own
   * workspace's or its project's own — so an IR naming some other item
   * cannot make that item look used and block its delete. A row already
   * there is skipped rather than failing the save.
   */
  rewriteWorkflowStatements(
    tx: AnyDb,
    uses: WorkflowLibraryUses,
    now: string,
    onlyIf?: SQL,
  ): unknown[] {
    const u = this.t.libraryUsages
    const guarded = onlyIf ? sql` and ${onlyIf}` : sql``
    const statements: unknown[] = [
      tx
        .delete(u)
        .where(sql`${u.workflowId} = ${uses.workflowId}${guarded}`)
        .returning({ id: u.id }),
    ]
    const blank = {
      id: null,
      workflowId: uses.workflowId,
      consumerItemId: null,
      slug: null,
      nodeId: null,
      createdAt: now,
    }
    const slugs = [...new Set(uses.slugs)]
    if (slugs.length > 0) {
      // One row per slug, so the id is the pair: a rewrite never races itself into duplicates.
      const listed =
        this.dialect === 'pg'
          ? sql`json_array_elements_text(${JSON.stringify(slugs)}::json) as listed(value)`
          : sql`json_each(${JSON.stringify(slugs)}) as listed`
      const fields = {
        ...boundFields(u, blank),
        id: sql`${uses.workflowId} || ':' || listed.value`,
        slug: sql`listed.value`,
      }
      statements.push(
        tx
          .insert(u)
          // Always a WHERE: without one SQLite reads the upsert's ON as a join's.
          .select(
            tx
              .select(fields)
              .from(listed)
              .where(onlyIf ?? sql`true`),
          )
          .onConflictDoNothing()
          .returning({ id: u.id }),
      )
    }
    // Every placed node in one INSERT … SELECT: only items in the workflow's
    // reach (its own workspace's or its project's own, read from the
    // workflow row in the same statement) get a row.
    if (uses.nodeItemIds.length > 0) {
      const n = this.t.libraryItems
      const wf = aliasedTable(this.t.workflows, 'lww')
      const fields = {
        ...boundFields(u, blank),
        // A slug has no ':', so a node's id can never meet a slug row's.
        id: sql`${uses.workflowId} || ':node:' || ${n.id}`,
        nodeId: sql`${n.id}`,
      }
      const inReach = sql`${n.id} in ${idList(this.dialect, [...new Set(uses.nodeItemIds)])} and ${n.kind} = 'node' and exists (select 1 from ${aliasedFrom(wf)} where ${wf.id} = ${uses.workflowId} and ${wf.projectId} = ${n.projectId} and coalesce(${n.workspaceId}, '') in (coalesce(${wf.workspaceId}, ''), ''))${guarded}`
      statements.push(
        tx
          .insert(u)
          .select(tx.select(fields).from(n).where(inReach))
          .onConflictDoNothing()
          .returning({ id: u.id }),
      )
    }
    return statements
  }

  /**
   * What `slugs` resolve to for a consumer at `place`, the way a deploy
   * resolves them, each with its latest published version (null: never
   * published). A slug nothing in reach answers is absent.
   */
  async resolve(
    place: { projectId: string; workspaceId: string | null; consumerItemId?: string },
    slugs: string[],
  ): Promise<LibraryResolvedModule[]> {
    if (slugs.length === 0) return []
    const t = aliasedTable(this.t.libraryItems, 'lrs')
    const notSelf = place.consumerItemId ? sql` and ${t.id} <> ${place.consumerItemId}` : sql``
    return this.db
      .select({
        slug: t.slug,
        itemId: t.id,
        // fieldOf: with no joins the subquery's `t.id` would reach the driver as a bare `id`.
        latestVersion: fieldOf(this.fields.latestVersion(t)),
      })
      .from(t)
      .where(
        sql`${t.slug} in ${idList(this.dialect, slugs)}${notSelf} and ${this.fields.resolves(t, {
          projectId: place.projectId,
          ownerKey: place.workspaceId ?? '',
        })}`,
      )
  }

  /** What the item imports and who uses it, as the caller may see them: one statement. */
  async usages(userId: string, itemId: string): Promise<LibraryUsages> {
    const anchor = this.t.libraryItems
    const rows = await this.db
      .select({
        // fieldOf: a statement with no joins would strip the subqueries' qualifiers.
        uses: fieldOf(this.usesJson(anchor)),
        usedBy: fieldOf(this.consumersJson(userId, anchor)),
        usedByHidden: fieldOf(this.consumersCount(userId, anchor)),
      })
      .from(anchor)
      .where(eq(anchor.id, itemId))
      .limit(1)
    const row = rows[0]
    return {
      uses: readJsonArray<LibraryUses>(row?.uses),
      usedBy: {
        visible: readJsonArray<LibraryConsumers['visible'][number]>(row?.usedBy),
        hiddenCount: Number(row?.usedByHidden ?? 0),
      },
    }
  }

  /** Who uses the item, as the caller may see them: one statement. */
  async consumers(userId: string, itemId: string): Promise<LibraryConsumers> {
    const anchor = this.t.libraryItems
    const rows = await this.db
      .select({
        usedBy: fieldOf(this.consumersJson(userId, anchor)),
        usedByHidden: fieldOf(this.consumersCount(userId, anchor)),
      })
      .from(anchor)
      .where(eq(anchor.id, itemId))
      .limit(1)
    return {
      visible: readJsonArray<LibraryConsumers['visible'][number]>(rows[0]?.usedBy),
      hiddenCount: Number(rows[0]?.usedByHidden ?? 0),
    }
  }

  // The modules consumer `c` (an outer library_items row) imports, as resolved from where it sits.
  private usesFrom(c: AnyDb, u: AnyDb, t: AnyDb): SQL {
    return sql`${aliasedFrom(u)} inner join ${aliasedFrom(t)} on ${t.slug} = ${u.slug} and ${t.id} <> ${c.id} and ${this.fields.resolves(t, { projectId: c.projectId, ownerKey: sql`coalesce(${c.workspaceId}, '')` })} where ${u.consumerItemId} = ${c.id}`
  }

  private usesJson(c: AnyDb): SQL {
    const u = aliasedTable(this.t.libraryUsages, 'luu')
    const t = aliasedTable(this.t.libraryItems, 'lui')
    const json = jsonArrayOf(
      this.dialect,
      { id: t.id, kind: t.kind, slug: t.slug, name: t.name, owner: this.fields.ownerJson(t) },
      sql`${t.name}`,
    )
    return sql`(select ${json} from ${this.usesFrom(c, u, t)})`
  }

  // A consumer is visible when the caller can open its workspace (a
  // workflow) or the item itself.
  private consumerVisible(userId: string, wf: AnyDb, ci: AnyDb): SQL {
    return sql`(case when ${wf.id} is not null then ${this.roles.workflowVisible(userId, wf.workspaceId)} else ${this.fields.readable(userId, ci)} end)`
  }

  private consumersJson(userId: string, i: AnyDb): SQL {
    const u = aliasedTable(this.t.libraryUsages, 'lcu')
    const wf = aliasedTable(this.t.workflows, 'lcw')
    const ci = aliasedTable(this.t.libraryItems, 'lci')
    const ws = aliasedTable(this.t.workspaces, 'lcs')
    const fn = this.dialect === 'pg' ? sql`json_build_object` : sql`json_object`
    const consumer = sql`(case when ${wf.id} is not null then ${fn}('kind', 'workflow', 'id', ${wf.id}, 'name', ${wf.name}, 'workspace', ${nestedJson(this.dialect, sql`(select ${fn}('id', ${ws.id}, 'name', ${ws.name}) from ${aliasedFrom(ws)} where ${ws.id} = ${wf.workspaceId})`)}, 'runs', ${this.runsVersion(wf, i)}) else ${fn}('kind', 'item', 'id', ${ci.id}, 'itemKind', ${ci.kind}, 'name', ${ci.name}, 'slug', ${ci.slug}, 'owner', ${this.fields.ownerJson(ci)}) end)`
    // Both dialects order by name, so a refusal names consumers the same way on each.
    const order = sql`coalesce(${wf.name}, ${ci.name}), ${u.id}`
    const agg =
      this.dialect === 'pg'
        ? sql`coalesce(json_agg(${consumer} order by ${order}), '[]'::json)`
        : sql`json_group_array(json(${consumer}) order by ${order})`
    return sql`(select ${agg} from ${this.fields.consumerJoins(u, wf, ci)} where ${this.fields.usageMatches(i, u, wf, ci)} and ${this.consumerVisible(userId, wf, ci)})`
  }

  private consumersCount(userId: string, i: AnyDb): SQL<number> {
    const u = aliasedTable(this.t.libraryUsages, 'lhu')
    const wf = aliasedTable(this.t.workflows, 'lhw')
    const ci = aliasedTable(this.t.libraryItems, 'lhi')
    return sql<number>`(select count(*) from ${this.fields.consumerJoins(u, wf, ci)} where ${this.fields.usageMatches(i, u, wf, ci)} and not ${this.consumerVisible(userId, wf, ci)})`
  }

  /** The version of the item the workflow's newest live deployment bundled. */
  private runsVersion(wf: AnyDb, i: AnyDb): SQL {
    const dlv = aliasedTable(this.t.deploymentLibraryVersions, 'lrv')
    const d = aliasedTable(this.t.deployments, 'lrd')
    const newer = aliasedTable(this.t.deployments, 'lrn')
    return sql`(select ${dlv.version} from ${aliasedFrom(dlv)} inner join ${aliasedFrom(d)} on ${d.id} = ${dlv.deploymentId} where ${d.workflowId} = ${wf.id} and ${dlv.itemId} = ${i.id} and ${liveOnItsAccount(d, newer)} order by ${d.createdAt} desc limit 1)`
  }

  /** Whether anything uses the item at all (blocks a delete, and a module's slug change). */
  used(i: AnyDb): SQL {
    const u = aliasedTable(this.t.libraryUsages, 'lus')
    const wf = aliasedTable(this.t.workflows, 'lusw')
    const ci = aliasedTable(this.t.libraryItems, 'lusi')
    return sql`exists (select 1 from ${this.fields.consumerJoins(u, wf, ci)} where ${this.fields.usageMatches(i, u, wf, ci)})`
  }
}
