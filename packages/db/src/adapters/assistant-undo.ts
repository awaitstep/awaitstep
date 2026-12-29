import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantPerson,
  AssistantUndoState,
  AssistantUndoStore,
  KeptDraft,
  UndoRead,
} from '../assistant-types.js'
import { atomicallyReturning } from './atomic.js'
import { draftHeld, draftSize, draftSnapshot, draftStamp, type DraftTables } from './draft-stamp.js'
import { boundFields } from './insert-where.js'
import {
  aliasedFrom,
  fieldOf,
  jsonObjectOf,
  readJsonArray,
  readJsonObject,
  type Dialect,
} from './json-array.js'
import type { LibraryUsagesAdapter } from './library-usages.js'
import { workflowCallStatements, type WorkflowCallTables } from './workflow-calls.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * The most characters a kept draft may hold: D1 stores no larger row than
 * 2 MB, and a save must not fail for the copy that would undo it. A larger
 * draft is saved without one, so its change can't be undone.
 */
const KEPT_MAX = 1_500_000

export interface UndoTables extends DraftTables {
  assistantUndo: AnyTable
  assistantTurns: AnyTable
  assistantChats: AnyTable
  workflows: AnyTable
  user: AnyTable
}

/** What the unit that writes a draft adds around its own statements, for a write made by the Assistant. */
export interface DraftKeeper {
  before: unknown[]
  after: unknown[]
}

/** Whose turn a chat's rows are: the person's, in that organization. */
export function turnOf(t: UndoTables, person: AssistantPerson, turnId: SQL | AnyTable): SQL {
  const turn = aliasedTable(t.assistantTurns, 'otn')
  const chat = aliasedTable(t.assistantChats, 'och')
  return sql`exists (select 1 from ${aliasedFrom(turn)} inner join ${aliasedFrom(chat)} on ${chat.id} = ${turn.chatId} where ${turn.id} = ${turnId} and ${chat.userId} = ${person.userId} and ${chat.organizationId} = ${person.organizationId})`
}

/**
 * Keeps a draft before the Assistant's turn first changes it, and puts it
 * back. Keeping is part of the unit that writes the draft, so what is kept is
 * exactly what the write replaced; putting back swaps the two, guarded on the
 * draft still being the one the row last left.
 */
export class AssistantUndoAdapter implements AssistantUndoStore {
  constructor(
    private db: AnyTable,
    private t: UndoTables,
    private calls: WorkflowCallTables,
    private usages: LibraryUsagesAdapter,
    private dialect: Dialect,
  ) {}

  /** The statements around a write of `workflowId`'s draft; on Postgres its row must already be held. */
  keeper(tx: AnyTable, turnId: string, workflowId: string, keptId: string): DraftKeeper {
    const { assistantUndo: k, assistantTurns: turns, assistantChats: chats, workflows: w } = this.t
    const stamp = draftStamp(this.dialect, this.t, workflowId)
    const mine = and(eq(k.turnId, turnId), eq(k.workflowId, workflowId))
    const kept = aliasedTable(k, 'kpt')
    const turn = aliasedTable(turns, 'ktn')
    const chat = aliasedTable(chats, 'kch')
    const personOf = (id: SQL | string) =>
      sql`(select ${chat.userId} from ${aliasedFrom(turn)} inner join ${aliasedFrom(chat)} on ${chat.id} = ${turn.chatId} where ${turn.id} = ${id})`
    const row = boundFields(k, { id: keptId, turnId, workflowId, state: 'kept' })
    return {
      before: [
        // Stopped meanwhile: a null id fails the unit, so nothing is written for it any more. A batch
        // (D1) can't be called off by what a statement finds.
        tx
          .insert(k)
          .select(
            tx
              .select({
                ...boundFields(k, { turnId, workflowId, state: 'kept', content: '', stamp: '' }),
                id: sql`null`.as('id'),
              })
              .from(w)
              .where(
                and(
                  eq(w.id, workflowId),
                  sql`not exists (select 1 from ${aliasedFrom(turn)} where ${turn.id} = ${turnId} and ${turn.status} = 'running')`,
                ),
              ),
          )
          .returning({ id: k.id }),
        // Someone else's change since the turn's last one: undoing would take theirs back too.
        tx
          .update(k)
          .set({ state: 'mixed' })
          .where(and(mine, eq(k.state, 'kept'), sql`${k.stamp} <> ${stamp}`))
          .returning({ id: k.id }),
        tx
          .insert(k)
          .select(
            tx
              .select({
                ...row,
                content: draftSnapshot(this.dialect, this.t, sql`${workflowId}`).as('content'),
                stamp: stamp.as('stamp'),
              })
              .from(w)
              .where(
                and(
                  eq(w.id, workflowId),
                  sql`${draftSize(this.t, sql`${workflowId}`)} <= ${KEPT_MAX}`,
                ),
              ),
          )
          .onConflictDoNothing({ target: [k.turnId, k.workflowId] })
          .returning({ id: k.id }),
      ],
      after: [
        // The write was refused, or changed nothing: there is nothing to undo.
        tx
          .delete(k)
          .where(and(eq(k.id, keptId), sql`${k.stamp} = ${stamp}`))
          .returning({ id: k.id }),
        tx
          .update(k)
          .set({ stamp })
          .where(and(mine, eq(k.state, 'kept')))
          .returning({ id: k.id }),
        // An older message's copy could not be put back over this change.
        tx
          .delete(k)
          .where(
            and(
              eq(k.workflowId, workflowId),
              sql`${k.turnId} <> ${turnId}`,
              sql`${personOf(sql`${k}.turn_id`)} = ${personOf(turnId)}`,
              sql`exists (select 1 from ${aliasedFrom(kept)} where ${kept.turnId} = ${turnId} and ${kept.workflowId} = ${workflowId})`,
            ),
          )
          .returning({ id: k.id }),
      ],
    }
  }

  async ofTurn(
    turnId: string,
  ): Promise<{ id: string; workflowId: string; workflowName: string }[]> {
    const { assistantUndo: k, workflows: w } = this.t
    return this.db
      .select({ id: k.id, workflowId: k.workflowId, workflowName: w.name })
      .from(k)
      .innerJoin(w, eq(w.id, k.workflowId))
      .where(eq(k.turnId, turnId))
  }

  async read(person: AssistantPerson, id: string): Promise<UndoRead | null> {
    const { assistantUndo: k, workflowVersions, user } = this.t
    const v = aliasedTable(workflowVersions, 'urv')
    const u = aliasedTable(user, 'uru')
    const workflowId = sql`${k}.workflow_id`
    const newest = (value: SQL, join = sql``) =>
      sql`(select ${value} from ${aliasedFrom(v)}${join} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1)`
    const rows = await this.db
      .select({
        workflowId: k.workflowId,
        state: k.state,
        content: k.content,
        claim: k.claim,
        newest: fieldOf(newest(jsonObjectOf(this.dialect, { id: v.id, version: v.version }))),
        changedByName: fieldOf(
          newest(sql`${u.name}`, sql` left join ${aliasedFrom(u)} on ${u.id} = ${v.createdBy}`),
        ),
        current: fieldOf(
          sql`case when ${k}.stamp = ${draftStamp(this.dialect, this.t, workflowId)} then 1 else 0 end`,
        ),
        held: fieldOf(
          sql`case when ${draftHeld(this.dialect, this.t, workflowId, sql`${k}.content`)} then 1 else 0 end`,
        ),
      })
      .from(k)
      .where(and(eq(k.id, id), turnOf(this.t, person, sql`${k}.turn_id`)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    const content = readJsonObject<{ version: KeptDraft['version']; files: unknown }>(row.content)!
    return {
      workflowId: row.workflowId,
      state: row.state,
      content: {
        version: content.version,
        files: readJsonArray<KeptDraft['files'][number]>(content.files),
      },
      claim: row.claim,
      newest: readJsonObject<{ id: string; version: number }>(row.newest),
      changedByName: row.changedByName ?? null,
      current: Number(row.current) === 1,
      held: Number(row.held) === 1,
    }
  }

  async swap(
    person: AssistantPerson,
    id: string,
    read: UndoRead,
    follows: { uses: { slugs: string[]; nodeItemIds: string[] }; calls: string[] },
    claim: string,
    now: string,
  ): Promise<boolean> {
    if (read.state === 'mixed') return false
    const { assistantUndo: k, workflows: w, workflowFiles: f } = this.t
    const { workflowId, content } = read
    const stamp = draftStamp(this.dialect, this.t, workflowId)
    const next: AssistantUndoState = read.state === 'kept' ? 'undone' : 'kept'
    const held = aliasedTable(k, 'usk')
    const claimed = sql`exists (select 1 from ${aliasedFrom(held)} where ${held.id} = ${id} and ${held.claim} = ${claim})`
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => {
      const statements: AnyTable[] = []
      if (this.dialect === 'pg') {
        statements.push(
          tx.select({ id: w.id }).from(w).where(eq(w.id, workflowId)).for('no key update'),
        )
      }
      statements.push(
        // Everything after this waits on it: one press takes the row, with the draft still as it left it.
        tx
          .update(k)
          .set({ claim, content: draftSnapshot(this.dialect, this.t, sql`${workflowId}`) })
          .where(
            and(
              eq(k.id, id),
              eq(k.state, read.state),
              read.claim === null ? sql`${k.claim} is null` : eq(k.claim, read.claim),
              eq(k.stamp, stamp),
              sql`not ${draftHeld(this.dialect, this.t, workflowId, sql`${k}.content`)}`,
              sql`${draftSize(this.t, sql`${workflowId}`)} <= ${KEPT_MAX}`,
              turnOf(this.t, person, sql`${k}.turn_id`),
            ),
          )
          .returning({ id: k.id }),
        ...this.versionStatements(tx, workflowId, content.version, read.newest, claimed, now),
        tx
          .delete(f)
          .where(and(eq(f.workflowId, workflowId), claimed))
          .returning({ id: f.id }),
        ...content.files.map((file) =>
          tx
            .insert(f)
            .select(
              tx
                .select(boundFields(f, { ...file, workflowId }))
                .from(w)
                .where(and(eq(w.id, workflowId), claimed)),
            )
            .returning({ id: f.id }),
        ),
        ...this.usages.rewriteWorkflowStatements(tx, { workflowId, ...follows.uses }, now, claimed),
        ...workflowCallStatements(tx, this.calls, this.dialect, workflowId, follows.calls, claimed),
        tx
          .update(k)
          .set({ state: next, stamp })
          .where(and(eq(k.id, id), eq(k.claim, claim)))
          .returning({ id: k.id }),
      )
      return statements
    })
    return results.at(-1)!.length > 0
  }

  /** The kept version in place of the newest one; none kept means the draft had none yet. */
  private versionStatements(
    tx: AnyTable,
    workflowId: string,
    kept: KeptDraft['version'],
    newest: UndoRead['newest'],
    claimed: SQL,
    now: string,
  ): unknown[] {
    const { workflowVersions: v, workflows: w } = this.t
    if (kept && newest?.id === kept.id) {
      return [
        tx
          .update(v)
          .set({ ir: kept.ir, createdBy: kept.createdBy, createdAt: kept.createdAt })
          .where(and(eq(v.id, kept.id), claimed))
          .returning({ id: v.id }),
      ]
    }
    const added = kept !== null && (newest === null || kept.version > newest.version)
    return [
      added
        ? tx
            .insert(v)
            .select(
              tx
                .select(boundFields(v, { ...kept, workflowId, sourceMode: 'generated' }))
                .from(w)
                .where(and(eq(w.id, workflowId), claimed)),
            )
            .returning({ id: v.id })
        : tx
            .delete(v)
            .where(and(eq(v.id, newest?.id ?? ''), claimed))
            .returning({ id: v.id }),
      tx
        .update(w)
        .set({ currentVersionId: kept?.id ?? null, updatedAt: now })
        .where(and(eq(w.id, workflowId), claimed))
        .returning({ id: w.id }),
    ]
  }
}
