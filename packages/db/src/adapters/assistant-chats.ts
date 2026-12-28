import { aliasedTable, and, desc, eq, lt, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantChatContent,
  AssistantChatListRow,
  AssistantChatStore,
  AssistantPerson,
  AssistantRound,
  AssistantTurnStatus,
  NewAssistantTurn,
} from '../assistant-types.js'
import { isUniqueViolation } from '../db-errors.js'
import { actionFields, readActionRow } from './assistant-actions.js'
import { atomicallyReturning } from './atomic.js'
import { draftHeld, draftStamp, type DraftTables } from './draft-stamp.js'
import { boundFields } from './insert-where.js'
import {
  aliasedFrom,
  fieldOf,
  isoText,
  jsonArrayOf,
  readJsonArray,
  type Dialect,
} from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface AssistantChatTables extends DraftTables {
  assistantChats: AnyTable
  assistantTurns: AnyTable
  assistantRounds: AnyTable
  assistantUndo: AnyTable
  assistantActions: AnyTable
  workflows: AnyTable
  workspaces: AnyTable
  projects: AnyTable
  user: AnyTable
}

/** Conversations with the Assistant. Whose they are is in every statement a person's request reaches. */
export class AssistantChatsAdapter implements AssistantChatStore {
  constructor(
    private db: AnyTable,
    private t: AssistantChatTables,
    private dialect: Dialect,
  ) {}

  async list(person: AssistantPerson, limit: number): Promise<AssistantChatListRow[]> {
    const { assistantChats: c, workflows: w, workspaces: s, projects: p } = this.t
    return this.db
      .select({ ...this.chatFields(), projectSlug: p.slug, workspaceSlug: s.slug })
      .from(c)
      .leftJoin(w, eq(w.id, c.workflowId))
      .leftJoin(s, eq(s.id, w.workspaceId))
      .leftJoin(p, eq(p.id, w.projectId))
      .where(this.owned(person))
      .orderBy(desc(c.updatedAt), desc(c.id))
      .limit(limit)
  }

  async latestAbout(person: AssistantPerson, workflowId: string): Promise<string | null> {
    const c = this.t.assistantChats
    const rows = await this.db
      .select({ id: c.id })
      .from(c)
      .where(and(eq(c.workflowId, workflowId), this.owned(person)))
      .orderBy(desc(c.updatedAt), desc(c.id))
      .limit(1)
    return rows[0]?.id ?? null
  }

  async get(
    person: AssistantPerson,
    chatId: string,
    now: string,
  ): Promise<AssistantChatContent | null> {
    const {
      assistantChats: c,
      assistantTurns,
      assistantRounds,
      assistantUndo,
      assistantActions,
      workflows: w,
    } = this.t
    const { dialect } = this
    const turn = aliasedTable(assistantTurns, 'atn')
    const round = aliasedTable(assistantRounds, 'ard')
    const kept = aliasedTable(assistantUndo, 'aun')
    const action = aliasedTable(assistantActions, 'aac')
    const about = aliasedTable(w, 'aaw')
    const ofChat = sql`${turn.chatId} = ${chatId}`
    const joined = (table: AnyTable, turnId: AnyTable) =>
      sql`${aliasedFrom(table)} inner join ${aliasedFrom(turn)} on ${turn.id} = ${turnId}`
    const rows = await this.db
      .select({
        ...this.chatFields(),
        turns: fieldOf(
          sql`(select ${jsonArrayOf(
            dialect,
            {
              id: turn.id,
              text: turn.text,
              status: turn.status,
              reason: turn.reason,
              place: turn.place,
              heardAt: isoText(dialect, turn.heardAt),
              createdAt: isoText(dialect, turn.createdAt),
            },
            sql`${turn.seq}`,
          )} from ${aliasedFrom(turn)} where ${ofChat})`,
        ),
        rounds: fieldOf(
          sql`(select ${jsonArrayOf(
            dialect,
            {
              turnId: round.turnId,
              seq: round.seq,
              content: round.content,
              nativeFor: round.nativeFor,
              native: round.native,
            },
            sql`${turn.seq}, ${round.seq}`,
          )} from ${joined(round, round.turnId)} where ${ofChat})`,
        ),
        changes: fieldOf(
          sql`(select ${jsonArrayOf(dialect, {
            id: kept.id,
            turnId: kept.turnId,
            workflowId: kept.workflowId,
            workflowName: about.name,
            state: kept.state,
            current: sql`case when ${kept.stamp} = ${draftStamp(dialect, this.t, kept.workflowId)} and not ${draftHeld(dialect, this.t, kept.workflowId, kept.content)} then 1 else 0 end`,
          })} from ${joined(kept, kept.turnId)} inner join ${aliasedFrom(about)} on ${about.id} = ${kept.workflowId} where ${ofChat})`,
        ),
        actions: fieldOf(
          sql`(select ${jsonArrayOf(
            dialect,
            actionFields(dialect, this.t, action, now),
            sql`${turn.seq}, ${action.createdAt}, ${action.id}`,
          )} from ${joined(action, action.turnId)} where ${ofChat})`,
        ),
      })
      .from(c)
      .leftJoin(w, eq(w.id, c.workflowId))
      .where(and(eq(c.id, chatId), this.owned(person)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    const { turns, rounds, changes, actions, ...chat } = row
    return {
      chat,
      turns: readJsonArray(turns),
      rounds: readJsonArray(rounds),
      changes: readJsonArray<AssistantChatContent['changes'][number]>(changes).map((change) => ({
        ...change,
        current: Number(change.current) === 1,
      })),
      actions: readJsonArray<Record<string, unknown>>(actions).map(readActionRow),
    }
  }

  async delete(person: AssistantPerson, chatId: string): Promise<boolean> {
    const c = this.t.assistantChats
    const rows = await this.db
      .delete(c)
      .where(and(eq(c.id, chatId), this.owned(person)))
      .returning({ id: c.id })
    return rows.length > 0
  }

  async begin(
    person: AssistantPerson,
    turn: NewAssistantTurn,
  ): Promise<'begun' | 'busy' | 'missing'> {
    const { assistantChats: c, assistantTurns: n } = this.t
    const { chatId, now } = turn
    const others = aliasedTable(n, 'btn')
    const ofChat = sql`${others.chatId} = ${chatId}`
    const row = boundFields(n, {
      id: turn.id,
      chatId,
      text: turn.text,
      status: 'running',
      place: turn.place,
      heardAt: now,
      createdAt: now,
    })
    try {
      const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
        ...(turn.newChat
          ? [
              tx
                .insert(c)
                .values({
                  id: chatId,
                  ...person,
                  title: turn.newChat.title,
                  workflowId: turn.workflowId,
                  createdAt: now,
                  updatedAt: now,
                })
                .returning({ id: c.id }),
            ]
          : [
              // Held to the end of the unit: it is also what makes a second message wait for this one.
              tx
                .update(c)
                .set({ updatedAt: now, ...(turn.workflowId && { workflowId: turn.workflowId }) })
                .where(and(eq(c.id, chatId), this.owned(person)))
                .returning({ id: c.id }),
            ]),
        tx
          .update(n)
          .set({ status: 'failed', reason: 'closed' })
          .where(
            and(
              eq(n.chatId, chatId),
              eq(n.status, 'running'),
              lt(n.heardAt, turn.deadBefore),
              sql`exists (select 1 from ${c} where ${c.id} = ${chatId} and ${this.owned(person)})`,
            ),
          )
          .returning({ id: n.id }),
        tx
          .insert(n)
          .select(
            tx
              .select({
                ...row,
                seq: sql`(select coalesce(max(${others.seq}), 0) + 1 from ${aliasedFrom(others)} where ${ofChat})`.as(
                  'seq',
                ),
              })
              .from(c)
              .where(
                and(
                  eq(c.id, chatId),
                  this.owned(person),
                  sql`not exists (select 1 from ${aliasedFrom(others)} where ${ofChat} and ${others.status} = 'running')`,
                ),
              ),
          )
          .returning({ id: n.id }),
      ])
      if (results[2]!.length > 0) return 'begun'
      return results[0]!.length > 0 ? 'busy' : 'missing'
    } catch (error) {
      if (isUniqueViolation(error)) return 'busy'
      throw error
    }
  }

  async addRound(
    turnId: string,
    seq: number,
    round: AssistantRound,
    now: string,
  ): Promise<boolean> {
    const { assistantTurns: n, assistantRounds: r } = this.t
    const running = and(eq(n.id, turnId), eq(n.status, 'running'))!
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx.update(n).set({ heardAt: now }).where(running).returning({ id: n.id }),
      tx
        .insert(r)
        .select(
          tx
            .select(boundFields(r, { turnId, seq, ...round }))
            .from(n)
            .where(running),
        )
        .returning({ id: r.turnId }),
    ])
    return results[1]!.length > 0
  }

  async heard(turnId: string, now: string): Promise<boolean> {
    const n = this.t.assistantTurns
    const rows = await this.db
      .update(n)
      .set({ heardAt: now })
      .where(and(eq(n.id, turnId), eq(n.status, 'running')))
      .returning({ id: n.id })
    return rows.length > 0
  }

  async end(
    turnId: string,
    status: Exclude<AssistantTurnStatus, 'running'>,
    reason: string | null,
    now: string,
    last?: AssistantRound & { seq: number },
  ): Promise<void> {
    const { assistantTurns: n, assistantRounds: r } = this.t
    const later = aliasedTable(n, 'etn')
    await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx
        .update(n)
        .set({ status, reason, heardAt: now })
        .where(and(eq(n.id, turnId), eq(n.status, 'running')))
        .returning({ id: n.id }),
      ...(last
        ? [
            tx
              .insert(r)
              .select(
                tx
                  .select(boundFields(r, { turnId, ...last }))
                  .from(n)
                  .where(
                    and(
                      eq(n.id, turnId),
                      sql`not exists (select 1 from ${aliasedFrom(later)} where ${later.chatId} = ${n.chatId} and ${later.seq} > ${n}.seq)`,
                    ),
                  ),
              )
              .onConflictDoNothing({ target: [r.turnId, r.seq] })
              .returning({ id: r.turnId }),
          ]
        : []),
    ])
  }

  async stop(person: AssistantPerson, chatId: string, now: string): Promise<boolean> {
    const { assistantChats: c, assistantTurns: n } = this.t
    const rows = await this.db
      .update(n)
      .set({ status: 'stopped', reason: 'stopped', heardAt: now })
      .where(
        and(
          eq(n.chatId, chatId),
          eq(n.status, 'running'),
          sql`exists (select 1 from ${c} where ${c.id} = ${chatId} and ${this.owned(person)})`,
        ),
      )
      .returning({ id: n.id })
    return rows.length > 0
  }

  async about(turnId: string, workflowId: string): Promise<void> {
    const { assistantChats: c, assistantTurns: n, workflows: w } = this.t
    await this.db
      .update(c)
      .set({ workflowId })
      .where(
        and(
          sql`${c.id} = (select ${n.chatId} from ${n} where ${n.id} = ${turnId})`,
          sql`exists (select 1 from ${w} where ${w.id} = ${workflowId})`,
        ),
      )
  }

  private chatFields() {
    const { assistantChats: c, workflows: w } = this.t
    return {
      id: c.id,
      title: c.title,
      workflowId: c.workflowId,
      workflowName: w.name,
      updatedAt: c.updatedAt,
    }
  }

  private owned(person: AssistantPerson): SQL {
    const c = this.t.assistantChats
    return and(eq(c.organizationId, person.organizationId), eq(c.userId, person.userId))!
  }
}
