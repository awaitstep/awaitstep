import { aliasedTable, and, desc, eq, gte, isNull, lt, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantChangeRow,
  AssistantChatAbout,
  AssistantChatContent,
  AssistantChatRow,
  AssistantChatStore,
  AssistantNamesake,
  AssistantPerson,
  AssistantRecentRow,
  AssistantRound,
  AssistantRoundRow,
  AssistantSlugs,
  AssistantTurnContent,
  AssistantTurnRow,
  AssistantTurnStanding,
  AssistantTurnStatus,
  AssistantUse,
  AssistantValuesRow,
  NewAssistantTurn,
} from '../assistant-types.js'
import { isUniqueViolation } from '../db-errors.js'
import { actionFields, readActionRow } from './assistant-actions.js'
import { hasWaiting } from './assistant-proposals.js'
import { atomicallyReturning } from './atomic.js'
import { draftHeld, draftStamp, type ShippedTables } from './draft-stamp.js'
import { boundFields } from './insert-where.js'
import { countInChat, countInDay } from './assistant-usage.js'
import type { RoleFields } from './role-fields.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  jsonWhole,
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
  assistantProposals: AnyTable
  assistantActions: AnyTable
  assistantUsage: AnyTable
  assistantSettings: AnyTable
  assistantModels: AnyTable
  member: AnyTable
  session: AnyTable
  workspaces: AnyTable
  projects: AnyTable
  user: AnyTable
}

/** A round this short is kept however old: what was called, and what was said. */
const SHORT = 2_000

/** Written out, not bound: SQLite only then finds a chat's running turn by its index, not among all its turns. */
const isRunning = (turns: AnyTable) => sql`${turns.status} = 'running'`

/** Conversations with the Assistant. Whose they are is in every statement a person's request reaches. */
export class AssistantChatsAdapter implements AssistantChatStore {
  constructor(
    private db: AnyTable,
    private t: AssistantChatTables,
    private roles: RoleFields,
    private dialect: Dialect,
  ) {}

  async latestAbout(person: AssistantPerson, workflowId: string): Promise<AssistantChatAbout> {
    const { member: m, assistantSettings: s } = this.t
    const c = aliasedTable(this.t.assistantChats, 'lch')
    const n = aliasedTable(this.t.assistantTurns, 'ltn')
    const p = this.t.assistantProposals
    const rows = await this.db
      .select({
        off: s.off,
        waiting: fieldOf(sql`case when ${hasWaiting(p.changes)} then 1 else 0 end`),
        madeIn: fieldOf(
          sql`(select ${n.chatId} from ${aliasedFrom(n)} where ${n.id} = ${p.turnId})`,
        ),
        chatId: fieldOf(
          sql`(select ${c.id} from ${aliasedFrom(c)} where ${c.workflowId} = ${workflowId} and ${c.organizationId} = ${m.organizationId} and ${c.userId} = ${m.userId} order by ${c.updatedAt} desc, ${c.id} desc limit 1)`,
        ),
      })
      .from(m)
      .leftJoin(s, eq(s.organizationId, m.organizationId))
      .leftJoin(p, and(eq(p.workflowId, workflowId), eq(p.userId, m.userId)))
      .where(and(eq(m.organizationId, person.organizationId), eq(m.userId, person.userId)))
      .limit(1)
    const row = rows[0]
    const waiting = Number(row?.waiting ?? 0) === 1
    return {
      off: row?.off ?? false,
      chatId: (waiting ? row.madeIn : null) ?? row?.chatId ?? null,
      waiting,
    }
  }

  async recent(
    person: AssistantPerson,
    { project, limit }: { project?: string; limit: number },
  ): Promise<AssistantRecentRow[]> {
    const { assistantChats: c, workflows: w, workspaces: s, projects: p } = this.t
    const later = aliasedTable(c, 'rlc')
    return this.db
      .select({
        id: w.id,
        name: w.name,
        chatId: c.id,
        project: p.slug,
        workspace: s.slug,
        projectName: p.name,
        at: c.updatedAt,
      })
      .from(c)
      .innerJoin(w, this.workflowSeen(person))
      .innerJoin(s, eq(s.id, w.workspaceId))
      .innerJoin(p, eq(p.id, s.projectId))
      .where(
        and(
          this.owned(person),
          eq(p.organizationId, person.organizationId),
          project === undefined ? undefined : eq(p.slug, project),
          // The newest chat of each workflow, as its editor opens.
          sql`not exists (select 1 from ${aliasedFrom(later)} where ${later.workflowId} = ${c.workflowId} and ${later.organizationId} = ${c.organizationId} and ${later.userId} = ${c.userId} and (${later.updatedAt} > ${c.updatedAt} or (${later.updatedAt} = ${c.updatedAt} and ${later.id} > ${c.id})))`,
        ),
      )
      .orderBy(desc(c.updatedAt), desc(c.id))
      .limit(limit)
  }

  async values(person: AssistantPerson, workflowId: string): Promise<AssistantValuesRow | null> {
    const { workflows: w, projects: p } = this.t
    const pg = this.dialect === 'pg'
    const stored = sql`coalesce(nullif(${w.envVars}, ''), '[]')`
    const readable = jsonWhole(sql`${stored}`)
    const variables = pg
      ? sql`json_array_elements(${readable}) as v(value)`
      : sql`json_each(${stored}) as v`
    const field = (key: 'name' | 'value') =>
      sql.raw(pg ? `v.value ->> '${key}'` : `json_extract(v.value, '$.${key}')`)
    const rows = await this.db
      .select({
        organizationId: p.organizationId,
        projectId: p.id,
        workspaceId: w.workspaceId,
        canEdit: fieldOf(
          sql`case when ${this.roles.workflowEditable(person.userId, sql`${w.workspaceId}`)} then 1 else 0 end`,
        ),
        names: fieldOf(
          sql`(select ${jsonArrayOfValues(this.dialect, field('name'))} from ${variables} where ${field('value')} <> '')`,
        ),
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(
        and(
          eq(w.id, workflowId),
          eq(p.organizationId, person.organizationId),
          this.roles.workflowVisible(person.userId, sql`${w.workspaceId}`),
        ),
      )
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return { ...row, canEdit: Number(row.canEdit) === 1, names: readJsonArray<string>(row.names) }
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
    // Looked for in its text on Postgres: one character it can't unpack anywhere
    // in there (a NUL, half an emoji) must not make the chat unreadable. Inside
    // a value every quote is escaped, so only the key itself matches.
    const sentFor =
      dialect === 'pg'
        ? sql`substring(${turn.place} from '"workspace":[{]"id":"([^"]+)"')`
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
            projectName: touchedOf.name,
            workspaceName: touchedIn.name,
          })} from ${aliasedFrom(touched)} inner join ${aliasedFrom(touchedIn)} on ${touchedIn.id} = ${touched.workspaceId} inner join ${aliasedFrom(touchedOf)} on ${touchedOf.id} = ${touchedIn.projectId} where ${touched.id} in (select ${kept.workflowId} from ${aliasedFrom(kept)} where ${kept.turnId} = ${turn.id} union select ${action.targetId} from ${aliasedFrom(action)} where ${action.turnId} = ${turn.id}) and ${this.roles.workflowVisible(person.userId, sql`${touched.workspaceId}`)})`,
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
          })} in ('editor', 'admin')`,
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
        workflows: readJsonArray<AssistantTurnContent['workflows'][number]>(row['workflows']),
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
    const work = sql`(${long} > ${sql.raw(String(SHORT))} and ${this.hasAnswers()})`
    const all = sql`sum(${long}) over ()`
    // The newest of them stays, however long: without it an answer that goes on starts over.
    const older = sql`(sum(case when ${work} then 1 else 0 end) over (order by ${n.seq} desc, ${r.seq} desc) > 1)`
    const before = sql`(sum(${long}) over (order by ${n.seq}, ${r.seq}) - ${long})`
    const leftOut = sql`(case when ${all} <= ${most} then 0 else ((${all} - ${most} + ${step} - 1) / ${step}) * ${step} end)`
    const kept = (column: AnyTable) =>
      sql<
        string | null
      >`case when ${before} < ${leftOut} and ${work} and ${older} then null else ${column} end`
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

  async roundsOf(person: AssistantPerson, turnId: string): Promise<string[]> {
    const { assistantChats: c, assistantTurns: n, assistantRounds: r } = this.t
    const rows: { shown: string }[] = await this.db
      .select({ shown: r.shown })
      .from(r)
      .innerJoin(n, eq(n.id, r.turnId))
      .innerJoin(c, eq(c.id, n.chatId))
      .where(and(eq(r.turnId, turnId), this.owned(person)))
      .orderBy(r.seq)
    return rows.map(({ shown }) => shown)
  }

  async letGo(chatId: string, rounds: readonly { turnId: string; seq: number }[]): Promise<void> {
    if (rounds.length === 0) return
    const { assistantTurns: n, assistantRounds: r } = this.t
    const turns = [...new Set(rounds.map(({ turnId }) => turnId))]
    const each = rounds.map(({ turnId, seq }) => `${turnId}:${seq}`)
    await this.db
      .update(r)
      .set({ content: '', nativeFor: null, native: null })
      .where(
        and(
          sql`${r.turnId} in ${idList(this.dialect, turns)}`,
          sql`${r.turnId} || ':' || ${r.seq} in ${idList(this.dialect, each)}`,
          sql`exists (select 1 from ${n} where ${n.id} = ${r.turnId} and ${n.chatId} = ${chatId})`,
        ),
      )
  }

  async trim(before: string, limit: number): Promise<number> {
    const { assistantChats: c, assistantTurns: n, assistantRounds: r } = this.t
    // Written out as the index has it: a bound value would not match it.
    const kept = this.dialect === 'pg' ? sql`not ${c.trimmed}` : sql`${c.trimmed} = 0`
    const idle = and(kept, lt(c.updatedAt, before))
    const [chats, unopened]: { id: string }[][] = await Promise.all([
      this.db.select({ id: c.id }).from(c).where(idle).orderBy(c.updatedAt).limit(limit),
      this.db
        .select({ id: c.id })
        .from(c)
        .where(and(isNull(c.workflowId), lt(c.updatedAt, before)))
        .limit(limit),
    ])
    if (chats!.length + unopened!.length === 0) return 0
    const listed = (rows: { id: string }[]) =>
      sql`${c.id} in ${idList(
        this.dialect,
        rows.map(({ id }) => id),
      )}`
    const [trimmed, gone] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      // Asked again in the unit: one written in meanwhile keeps its work.
      tx
        .update(c)
        .set({ trimmed: true })
        .where(and(listed(chats!), idle))
        .returning({ id: c.id }),
      tx
        .delete(c)
        .where(and(listed(unopened!), isNull(c.workflowId), lt(c.updatedAt, before)))
        .returning({ id: c.id }),
      tx
        .update(r)
        .set({
          content: sql`case when length(${r.content}) > ${sql.raw(String(SHORT))} and ${this.hasAnswers()} then '' else ${r.content} end`,
          nativeFor: null,
          native: null,
        })
        .where(
          sql`${r.turnId} in (select ${n.id} from ${n} inner join ${c} on ${c.id} = ${n.chatId} where ${listed(chats!)} and ${c.trimmed})`,
        )
        .returning({ id: r.turnId }),
    ])
    return trimmed!.length + gone!.length
  }

  async begin(
    person: AssistantPerson,
    turn: NewAssistantTurn,
  ): Promise<'begun' | 'busy' | 'many' | 'missing'> {
    const { assistantChats: c, assistantTurns: n, user: u } = this.t
    const { chatId, now } = turn
    const replaces = turn.newChat?.replaces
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
                .set({
                  updatedAt: now,
                  trimmed: false,
                  ...(turn.workflowId && { workflowId: turn.workflowId }),
                })
                .where(and(eq(c.id, chatId), this.owned(person)))
                .returning({ id: c.id }),
            ]),
        tx
          .update(n)
          .set({ status: 'failed', reason: 'closed' })
          .where(
            and(
              eq(n.chatId, chatId),
              isRunning(n),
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
        // Only once the new one has its message: a refused one leaves the old chat as it was.
        ...(replaces && replaces !== chatId
          ? [
              tx
                .delete(c)
                .where(
                  and(
                    eq(c.id, replaces),
                    this.owned(person),
                    sql`exists (select 1 from ${aliasedFrom(others)} where ${others.id} = ${turn.id})`,
                  ),
                )
                .returning({ id: c.id }),
            ]
          : []),
      ])
      if (results.some((rows) => rows.some((row) => row.id === turn.id))) return 'begun'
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
    { used, ...round }: AssistantRound,
    now: string,
  ): Promise<boolean> {
    const { assistantTurns: n, assistantRounds: r } = this.t
    const [running] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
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
      ...this.counted(tx, turnId, used, now),
    ])
    return running!.length > 0
  }

  async heard(
    turnId: string,
    now: string | null,
    model: string | null,
    session: string | null,
  ): Promise<AssistantTurnStanding> {
    const { assistantTurns: n } = this.t
    const c = aliasedTable(this.t.assistantChats, 'hch')
    const m = aliasedTable(this.t.member, 'hmb')
    const s = aliasedTable(this.t.assistantSettings, 'hst')
    const own = aliasedTable(this.t.assistantModels, 'hmd')
    const ofIt = sql`select 1 from ${aliasedFrom(own)} where ${own.organizationId} = ${c.organizationId}`
    const same =
      model === null
        ? sql`not exists (${ofIt})`
        : sql`exists (${ofIt} and ${own.revision} = ${model})`
    const turnedOff =
      model === null
        ? sql`1 = 0`
        : sql`exists (${ofIt} and ${own.revision} = ${model} and ${own.off})`
    const isOff = sql`coalesce(${s.off}, ${this.dialect === 'pg' ? sql`false` : sql`0`})`
    const l = aliasedTable(this.t.session, 'hse')
    const ended =
      session === null
        ? sql`1 = 0`
        : sql`not exists (select 1 from ${aliasedFrom(l)} where ${l.id} = ${session})`
    const fields = {
      standing: fieldOf(
        sql`(select case when ${m.id} is null or ${ended} then 'closed' when ${isOff} then 'off' when ${turnedOff} then 'provider-off' when ${same} then 'running' else 'no-model' end from ${aliasedFrom(c)} left join ${aliasedFrom(m)} on ${m.organizationId} = ${c.organizationId} and ${m.userId} = ${c.userId} left join ${aliasedFrom(s)} on ${s.organizationId} = ${c.organizationId} where ${c.id} = ${n}.chat_id)`,
      ),
    }
    const running = and(eq(n.id, turnId), eq(n.status, 'running'))
    const rows = await (now === null
      ? this.db.select(fields).from(n).where(running)
      : this.db.update(n).set({ heardAt: now }).where(running).returning(fields))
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
    const { used, ...round } = last ?? {}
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
                  .select(boundFields(r, { turnId, ...round }))
                  .from(n)
                  .where(and(eq(n.id, turnId), this.isLast())),
              )
              .onConflictDoNothing({ target: [r.turnId, r.seq] })
              .returning({ id: r.turnId }),
          ]
        : []),
      ...this.counted(tx, turnId, used, now),
    ])
  }

  /** Adds what an answer used to its chat's totals and the day's, in the unit that keeps the answer. */
  private counted(tx: AnyTable, turnId: string, used: AssistantUse | undefined, now: string) {
    if (!used) return []
    return [
      ...(used.tokens ? [countInChat(tx, this.t, turnId, used.tokens)] : []),
      countInDay(tx, this.t, turnId, used, now),
    ]
  }

  async stop(person: AssistantPerson, chatId: string, now: string): Promise<boolean> {
    const { assistantChats: c, assistantTurns: n } = this.t
    const rows = await this.db
      .update(n)
      .set({ status: 'stopped', reason: 'stopped', heardAt: now })
      .where(
        and(
          eq(n.chatId, chatId),
          isRunning(n),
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

  async namesakes(person: AssistantPerson, workflowId: string): Promise<AssistantNamesake[]> {
    const w = aliasedTable(this.t.workflows, 'nsw')
    const s = aliasedTable(this.t.workspaces, 'nss')
    const p = aliasedTable(this.t.projects, 'nsp')
    const it = aliasedTable(this.t.workflows, 'nsi')
    return this.db
      .select({
        id: w.id,
        name: w.name,
        projectId: p.id,
        project: p.name,
        workspace: s.name,
      })
      .from(w)
      .innerJoin(s, eq(s.id, w.workspaceId))
      .innerJoin(p, eq(p.id, s.projectId))
      .where(
        and(
          eq(p.organizationId, person.organizationId),
          sql`lower(trim(${w.name})) = (select lower(trim(${it.name})) from ${aliasedFrom(it)} where ${it.id} = ${workflowId})`,
          this.roles.workflowVisible(person.userId, sql`${w.workspaceId}`),
        ),
      )
      .orderBy(p.name, s.name, w.id)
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
      tokens: { input: c.inputTokens, cached: c.cachedTokens, output: c.outputTokens },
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

  /** A round of tools, with what they answered; the last one of a message is what was said, and stays. */
  private hasAnswers(): SQL {
    return sql`${this.t.assistantRounds.content} like '%"answers":[%'`
  }

  private owned(person: AssistantPerson): SQL {
    const c = this.t.assistantChats
    return and(eq(c.organizationId, person.organizationId), eq(c.userId, person.userId))!
  }
}
