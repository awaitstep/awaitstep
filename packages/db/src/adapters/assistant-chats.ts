import { aliasedTable, and, desc, eq, gte, lt, or, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantChangeRow,
  AssistantChatAbout,
  AssistantChatContent,
  AssistantChatRow,
  AssistantChatStore,
  AssistantPerson,
  AssistantRound,
  AssistantRoundRow,
  AssistantSlugs,
  AssistantTurnRow,
  AssistantTurnStanding,
  AssistantTurnStatus,
  NewAssistantTurn,
} from '../assistant-types.js'
import { isUniqueViolation } from '../db-errors.js'
import {
  clampLimit,
  decodeCursor,
  paginateResults,
  type PaginatedResult,
  type PaginationParams,
} from '../pagination.js'
import { actionFields, readActionRow } from './assistant-actions.js'
import { atomicallyReturning } from './atomic.js'
import { draftHeld, draftStamp, type ShippedTables } from './draft-stamp.js'
import { boundFields } from './insert-where.js'
import type { RoleFields } from './role-fields.js'
import {
  aliasedFrom,
  fieldOf,
  jsonArrayOf,
  jsonArrayOfValues,
  readJsonArray,
  type Dialect,
} from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface AssistantChatTables extends ShippedTables {
  assistantChats: AnyTable
  assistantTurns: AnyTable
  assistantRounds: AnyTable
  assistantUndo: AnyTable
  assistantActions: AnyTable
  assistantSettings: AnyTable
  member: AnyTable
  workspaces: AnyTable
  projects: AnyTable
  user: AnyTable
}

/** A round this short is kept however old: what was called, and what was said. */
const SHORT = 2_000

/** Conversations with the Assistant. Whose they are is in every statement a person's request reaches. */
export class AssistantChatsAdapter implements AssistantChatStore {
  constructor(
    private db: AnyTable,
    private t: AssistantChatTables,
    private roles: RoleFields,
    private dialect: Dialect,
  ) {}

  async list(
    person: AssistantPerson,
    page: PaginationParams,
  ): Promise<PaginatedResult<AssistantChatRow>> {
    const limit = clampLimit(page.limit)
    const after = page.cursor ? decodeCursor(page.cursor) : null
    const { assistantChats: c, workflows: w, workspaces: s, projects: p } = this.t
    const rows: AssistantChatRow[] = await this.db
      .select(this.chatFields())
      .from(c)
      .leftJoin(w, this.workflowSeen(person))
      .leftJoin(s, eq(s.id, w.workspaceId))
      .leftJoin(p, eq(p.id, w.projectId))
      .where(
        and(
          this.owned(person),
          after === null
            ? undefined
            : or(
                lt(c.updatedAt, after.timestamp),
                and(eq(c.updatedAt, after.timestamp), lt(c.id, after.id)),
              ),
        ),
      )
      .orderBy(desc(c.updatedAt), desc(c.id))
      .limit(limit + 1)
    return paginateResults(rows, limit, (row) => row.updatedAt)
  }

  async latestAbout(person: AssistantPerson, workflowId: string): Promise<AssistantChatAbout> {
    const { member: m, assistantSettings: s } = this.t
    const c = aliasedTable(this.t.assistantChats, 'lch')
    const rows = await this.db
      .select({
        off: s.off,
        chatId: fieldOf(
          sql`(select ${c.id} from ${aliasedFrom(c)} where ${c.workflowId} = ${workflowId} and ${c.organizationId} = ${m.organizationId} and ${c.userId} = ${m.userId} order by ${c.updatedAt} desc, ${c.id} desc limit 1)`,
        ),
      })
      .from(m)
      .leftJoin(s, eq(s.organizationId, m.organizationId))
      .where(and(eq(m.organizationId, person.organizationId), eq(m.userId, person.userId)))
      .limit(1)
    return { off: rows[0]?.off ?? false, chatId: rows[0]?.chatId ?? null }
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
      workspaces: s,
      projects: p,
    } = this.t
    const { dialect } = this
    const turn = aliasedTable(assistantTurns, 'atn')
    const round = aliasedTable(assistantRounds, 'ard')
    const kept = aliasedTable(assistantUndo, 'aun')
    const action = aliasedTable(assistantActions, 'aac')
    const about = aliasedTable(w, 'aaw')
    const touched = aliasedTable(w, 'atw')
    const touchedIn = aliasedTable(s, 'ats')
    const touchedOf = aliasedTable(p, 'atp')
    const forWorkspace = aliasedTable(s, 'afs')
    const forProject = aliasedTable(p, 'afp')
    const sentFor =
      dialect === 'pg'
        ? sql`(${turn.place}::json->'workspace'->>'id')`
        : sql`json_extract(${turn.place}, '$.workspace.id')`
    // A row per message: a whole conversation as one value would pass D1's 2 MB for a long one.
    const rows: Record<string, unknown>[] = await this.db
      .select({
        chat: this.chatFields(),
        turn: {
          id: turn.id,
          text: turn.text,
          status: turn.status,
          reason: turn.reason,
          place: turn.place,
          heardAt: turn.heardAt,
          createdAt: turn.createdAt,
        },
        sentForProject: forProject.slug,
        sentForWorkspace: forWorkspace.slug,
        shown: fieldOf(
          sql`(select ${jsonArrayOfValues(dialect, sql`${round.shown}`, sql`${round.seq}`)} from ${aliasedFrom(round)} where ${round.turnId} = ${turn.id})`,
        ),
        changes: fieldOf(
          sql`(select ${jsonArrayOf(dialect, {
            id: kept.id,
            turnId: kept.turnId,
            workflowId: kept.workflowId,
            workflowName: about.name,
            state: kept.state,
            current: sql`case when ${kept.stamp} = ${draftStamp(dialect, this.t, kept.workflowId)} and not ${draftHeld(dialect, this.t, kept.workflowId, kept.content)} then 1 else 0 end`,
          })} from ${aliasedFrom(kept)} inner join ${aliasedFrom(about)} on ${about.id} = ${kept.workflowId} where ${kept.turnId} = ${turn.id} and ${this.roles.workflowVisible(person.userId, sql`${about.workspaceId}`)})`,
        ),
        workflows: fieldOf(
          sql`(select ${jsonArrayOf(dialect, {
            id: touched.id,
            project: touchedOf.slug,
            workspace: touchedIn.slug,
          })} from ${aliasedFrom(touched)} inner join ${aliasedFrom(touchedIn)} on ${touchedIn.id} = ${touched.workspaceId} inner join ${aliasedFrom(touchedOf)} on ${touchedOf.id} = ${touchedIn.projectId} where (${touched.id} in (select ${kept.workflowId} from ${aliasedFrom(kept)} where ${kept.turnId} = ${turn.id}) or ${touched.id} in (select ${action.targetId} from ${aliasedFrom(action)} where ${action.turnId} = ${turn.id})) and ${this.roles.workflowVisible(person.userId, sql`${touched.workspaceId}`)})`,
        ),
        actions: fieldOf(
          sql`(select ${jsonArrayOf(
            dialect,
            actionFields(dialect, this.t, action, now),
            sql`${action.createdAt}, ${action.id}`,
          )} from ${aliasedFrom(action)} where ${action.turnId} = ${turn.id})`,
        ),
      })
      .from(c)
      .innerJoin(turn, eq(turn.chatId, c.id))
      .leftJoin(w, this.workflowSeen(person))
      .leftJoin(s, eq(s.id, w.workspaceId))
      .leftJoin(p, eq(p.id, w.projectId))
      .leftJoin(forWorkspace, eq(forWorkspace.id, sentFor))
      .leftJoin(
        forProject,
        and(
          eq(forProject.id, forWorkspace.projectId),
          eq(forProject.organizationId, person.organizationId),
          sql`${this.roles.workspaceRoleOf(person.userId, {
            organizationId: forProject.organizationId,
            projectId: forProject.id,
            workspaceId: forWorkspace.id,
          })} is not null`,
        ),
      )
      .where(and(eq(c.id, chatId), this.owned(person)))
      .orderBy(turn.seq)
    if (rows.length === 0) return null
    return {
      chat: rows[0]!['chat'] as AssistantChatRow,
      turns: rows.map((row) => ({
        ...(row['turn'] as AssistantTurnRow),
        sentFor: row['sentForProject']
          ? {
              project: row['sentForProject'] as string,
              workspace: row['sentForWorkspace'] as string,
            }
          : null,
        workflows: readJsonArray<AssistantSlugs & { id: string }>(row['workflows']),
        shown: readJsonArray<string>(row['shown']),
        changes: readJsonArray<AssistantChangeRow>(row['changes']).map((change) => ({
          ...change,
          current: Number(change.current) === 1,
        })),
        actions: readJsonArray<Record<string, unknown>>(row['actions']).map(readActionRow),
      })),
    }
  }

  async rounds(person: AssistantPerson, chatId: string, max: number): Promise<AssistantRoundRow[]> {
    const { assistantChats: c, assistantTurns: n, assistantRounds: r } = this.t
    const step = sql.raw(String(Math.ceil(max / 2)))
    const most = sql.raw(String(max))
    const long = sql`length(${r.content})`
    const all = sql`sum(${long}) over ()`
    // The newest of them stays, however long: without it an answer that goes on starts over.
    const older = sql`(sum(case when ${long} > ${sql.raw(String(SHORT))} then 1 else 0 end) over (order by ${n.seq} desc, ${r.seq} desc) > 1)`
    const before = sql`(sum(${long}) over (order by ${n.seq}, ${r.seq}) - ${long})`
    const leftOut = sql`(case when ${all} <= ${most} then 0 else ((${all} - ${most} + ${step} - 1) / ${step}) * ${step} end)`
    const kept = (column: AnyTable) =>
      sql<
        string | null
      >`case when ${before} < ${leftOut} and ${long} > ${sql.raw(String(SHORT))} and ${older} then null else ${column} end`
    return this.db
      .select({
        turnId: r.turnId,
        seq: r.seq,
        content: kept(r.content),
        nativeFor: r.nativeFor,
        native: kept(r.native),
      })
      .from(r)
      .innerJoin(n, eq(n.id, r.turnId))
      .innerJoin(c, eq(c.id, n.chatId))
      .where(and(eq(c.id, chatId), this.owned(person)))
      .orderBy(n.seq, r.seq)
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
  ): Promise<'begun' | 'busy' | 'many' | 'missing'> {
    const { assistantChats: c, assistantTurns: n, user: u } = this.t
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
    const room = this.answersGoing(person, turn.deadBefore, turn.atOnce)
    try {
      const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
        // Held to the end of the unit: two messages sent at once are counted one after the other.
        ...(this.dialect === 'pg'
          ? [tx.select({ id: u.id }).from(u).where(eq(u.id, person.userId)).for('no key update')]
          : []),
        ...(turn.newChat
          ? [
              tx
                .insert(c)
                .select(
                  tx
                    .select(
                      boundFields(c, {
                        id: chatId,
                        ...person,
                        title: turn.newChat.title,
                        workflowId: turn.workflowId,
                        createdAt: now,
                        updatedAt: now,
                      }),
                    )
                    .from(u)
                    .where(and(eq(u.id, person.userId), room)),
                )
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
                  room,
                  sql`not exists (select 1 from ${aliasedFrom(others)} where ${ofChat} and ${others.status} = 'running')`,
                ),
              ),
          )
          .returning({ id: n.id }),
      ])
      if (results.at(-1)!.length > 0) return 'begun'
      if (turn.newChat) return 'many'
      const found = await this.db
        .select({
          busy: fieldOf(
            sql`case when exists (select 1 from ${aliasedFrom(others)} where ${ofChat} and ${others.status} = 'running') then 1 else 0 end`,
          ),
        })
        .from(c)
        .where(and(eq(c.id, chatId), this.owned(person)))
      if (found.length === 0) return 'missing'
      return Number(found[0].busy) === 1 ? 'busy' : 'many'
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
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx
        .update(n)
        .set({ heardAt: now })
        .where(and(eq(n.id, turnId), eq(n.status, 'running')))
        .returning({ id: n.id }),
      tx
        .insert(r)
        .select(
          tx
            .select(boundFields(r, { turnId, seq, ...round }))
            .from(n)
            .where(and(eq(n.id, turnId), this.isLast())),
        )
        .returning({ id: r.turnId }),
    ])
    return results[0]!.length > 0
  }

  async heard(turnId: string, now: string, model: string | null): Promise<AssistantTurnStanding> {
    const { assistantTurns: n } = this.t
    const c = aliasedTable(this.t.assistantChats, 'hch')
    const m = aliasedTable(this.t.member, 'hmb')
    const s = aliasedTable(this.t.assistantSettings, 'hst')
    const same =
      model === null
        ? sql`${s.provider} is null`
        : sql`(${s.provider} is not null and ${s.revision} = ${model})`
    const isOff = sql`coalesce(${s.off}, ${this.dialect === 'pg' ? sql`false` : sql`0`})`
    const rows = await this.db
      .update(n)
      .set({ heardAt: now })
      .where(and(eq(n.id, turnId), eq(n.status, 'running')))
      .returning({
        standing: fieldOf(
          sql`(select case when ${m.id} is null then 'closed' when ${isOff} then 'off' when ${same} then 'running' else 'no-model' end from ${aliasedFrom(c)} left join ${aliasedFrom(m)} on ${m.organizationId} = ${c.organizationId} and ${m.userId} = ${c.userId} left join ${aliasedFrom(s)} on ${s.organizationId} = ${c.organizationId} where ${c.id} = ${n}.chat_id)`,
        ),
      })
    return rows[0]?.standing ?? 'stopped'
  }

  async end(
    turnId: string,
    status: Exclude<AssistantTurnStatus, 'running'>,
    reason: string | null,
    now: string,
    last?: AssistantRound & { seq: number },
  ): Promise<void> {
    const { assistantTurns: n, assistantRounds: r } = this.t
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
                  .where(and(eq(n.id, turnId), this.isLast())),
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

  async about(turnId: string, workflowId: string): Promise<AssistantSlugs | null> {
    const { assistantChats: c, assistantTurns: n, workflows: w } = this.t
    const bw = aliasedTable(w, 'abw')
    const bs = aliasedTable(this.t.workspaces, 'abs')
    const bp = aliasedTable(this.t.projects, 'abp')
    const slugOf = (table: AnyTable, id: AnyTable) =>
      fieldOf(
        sql<string>`(select ${table.slug} from ${aliasedFrom(bw)} inner join ${aliasedFrom(table)} on ${table.id} = ${id} where ${bw.id} = ${workflowId})`,
      )
    const rows: AssistantSlugs[] = await this.db
      .update(c)
      .set({ workflowId })
      .where(
        and(
          sql`${c.id} = (select ${n.chatId} from ${n} where ${n.id} = ${turnId})`,
          sql`exists (select 1 from ${w} where ${w.id} = ${workflowId})`,
        ),
      )
      .returning({
        project: slugOf(bp, bw.projectId),
        workspace: slugOf(bs, bw.workspaceId),
      })
    return rows[0] ?? null
  }

  /** The conversation has not gone on after this turn. */
  private isLast(): SQL {
    const n = this.t.assistantTurns
    const later = aliasedTable(n, 'etn')
    return sql`not exists (select 1 from ${aliasedFrom(later)} where ${later.chatId} = ${n.chatId} and ${later.seq} > ${n}.seq)`
  }

  private chatFields() {
    const { assistantChats: c, workflows: w, workspaces: s, projects: p } = this.t
    return {
      id: c.id,
      title: c.title,
      workflowId: c.workflowId,
      workflowName: w.name,
      updatedAt: c.updatedAt,
      projectSlug: p.slug,
      workspaceSlug: s.slug,
    }
  }

  /** The chat's workflow, while its person may open it. */
  private workflowSeen(person: AssistantPerson): SQL {
    const { assistantChats: c, workflows: w } = this.t
    return and(
      eq(w.id, c.workflowId),
      this.roles.workflowVisible(person.userId, sql`${w.workspaceId}`),
    )!
  }

  /** Fewer than `most` messages of the person are being answered, in any chat. */
  private answersGoing(person: AssistantPerson, deadBefore: string, most: number): SQL {
    const chat = aliasedTable(this.t.assistantChats, 'gch')
    const turn = aliasedTable(this.t.assistantTurns, 'gtn')
    return sql`(select count(*) from ${aliasedFrom(turn)} inner join ${aliasedFrom(chat)} on ${chat.id} = ${turn.chatId} where ${chat.userId} = ${person.userId} and ${turn.status} = 'running' and ${gte(turn.heardAt, deadBefore)}) < ${sql.raw(String(most))}`
  }

  private owned(person: AssistantPerson): SQL {
    const c = this.t.assistantChats
    return and(eq(c.organizationId, person.organizationId), eq(c.userId, person.userId))!
  }
}
