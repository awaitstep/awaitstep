import { hasWaiting } from './assistant-proposals.js'
import { aliasedTable, and, eq, gt, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantActionKind,
  AssistantActionRow,
  AssistantActionStore,
  AssistantPerson,
  NewAssistantAction,
  PressedAction,
} from '../assistant-types.js'
import { atomicallyReturning } from './atomic.js'
import { turnOf, type UndoTables } from './assistant-undo.js'
import { itemStamp, shippedStamp, type ShippedTables } from './draft-stamp.js'
import { boundFields } from './insert-where.js'
import { aliasedFrom, fieldOf, isoText, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** An install ships nothing of ours that could change while its button waits. */
const INSTALL_STAMP = sql`'install'`

/** A test runs what is there when it is pressed: keeping some of the changes first takes nothing from it. */
const TEST_STAMP = sql`'test'`

/** What the action ships, as it is now. */
function actionStamp(
  dialect: Dialect,
  t: ShippedTables,
  kind: SQL | AnyTable,
  targetId: SQL | AnyTable,
): SQL {
  return sql`case when ${kind} = 'publish' then ${itemStamp(dialect, t, targetId)} when ${kind} = 'install' then ${INSTALL_STAMP} when ${kind} = 'test' then ${TEST_STAMP} else ${shippedStamp(dialect, t, targetId)} end`
}

/** An action as a page shows it: what it is called with stays here. `a` may be an alias. */
export function actionFields(dialect: Dialect, t: ShippedTables, a: AnyTable, now: string) {
  const expired =
    dialect === 'pg' ? sql`${a.expiresAt} <= ${now}::timestamp` : sql`${a.expiresAt} <= ${now}`
  return {
    id: a.id,
    turnId: a.turnId,
    kind: a.kind,
    targetId: a.targetId,
    facts: a.facts,
    status: a.status,
    result: a.result,
    stale: sql`case when ${a.status} = 'waiting' and (${expired} or ${a.stamp} <> ${actionStamp(dialect, t, a.kind, a.targetId)}) then 1 else 0 end`,
    createdAt: isoText(dialect, a.createdAt),
    pressedAt: isoText(dialect, a.pressedAt),
  }
}

export function readActionRow(row: Record<string, unknown>): AssistantActionRow {
  return { ...(row as unknown as AssistantActionRow), stale: Number(row['stale']) === 1 }
}

/** What the Assistant asked for, carried out only by the person's press, once. */
export class AssistantActionsAdapter implements AssistantActionStore {
  constructor(
    private db: AnyTable,
    private t: UndoTables &
      ShippedTables & {
        assistantActions: AnyTable
        assistantProposals: AnyTable
        assistantSettings: AnyTable
        projects: AnyTable
      },
    private dialect: Dialect,
  ) {}

  async propose(action: NewAssistantAction): Promise<boolean> {
    const { assistantActions: a, assistantTurns: n, workflows, libraryItems, projects } = this.t
    const { targetId, turnId, now } = action
    const [target, stamp] =
      action.kind === 'install'
        ? [projects, INSTALL_STAMP]
        : action.kind === 'publish'
          ? [libraryItems, itemStamp(this.dialect, this.t, targetId)]
          : [
              workflows,
              action.kind === 'test' ? TEST_STAMP : shippedStamp(this.dialect, this.t, targetId),
            ]
    const row = boundFields(a, { ...action, status: 'waiting', createdAt: now })
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      // Asked again: only the newest card can be pressed.
      tx
        .update(a)
        .set({ status: 'cancelled' })
        .where(
          and(
            eq(a.turnId, turnId),
            eq(a.targetId, targetId),
            eq(a.kind, action.kind),
            eq(a.status, 'waiting'),
          ),
        )
        .returning({ id: a.id }),
      tx
        .insert(a)
        .select(
          tx
            .select({ ...row, stamp: stamp.as('stamp') })
            .from(n)
            .innerJoin(target, eq(target.id, targetId))
            .where(and(eq(n.id, turnId), eq(n.status, 'running'))),
        )
        .returning({ id: a.id }),
    ])
    return results[1]!.length > 0
  }

  async press(person: AssistantPerson, id: string, now: string): Promise<PressedAction | null> {
    const { assistantActions: a, assistantSettings: o, workflows: w, projects: p } = this.t
    const proposal = aliasedTable(this.t.assistantProposals, 'pap')
    const item = aliasedTable(this.t.libraryItems, 'pit')
    const settings = aliasedTable(o, 'pso')
    const about = aliasedTable(w, 'pwf')
    const project = aliasedTable(p, 'ppr')
    const rows = await this.db
      .update(a)
      .set({ status: 'working', pressedAt: now })
      .where(
        and(
          this.waiting(person, id),
          gt(a.expiresAt, now),
          sql`${a}.stamp = ${actionStamp(this.dialect, this.t, sql`${a}.kind`, sql`${a}.target_id`)}`,
          sql`not exists (select 1 from ${aliasedFrom(settings)} where ${settings.organizationId} = ${person.organizationId} and ${settings.off})`,
          // They take what is saved: changes that still wait for the person come first.
          sql`(${a}.kind not in ('deploy', 'run') or not exists (select 1 from ${aliasedFrom(proposal)} where ${proposal.workflowId} = ${a}.target_id and ${proposal.userId} = ${person.userId} and ${hasWaiting(proposal.changes)}))`,
        ),
      )
      .returning({
        kind: a.kind,
        input: a.input,
        projectId: fieldOf(
          sql<
            string | null
          >`(select ${project.id} from ${aliasedFrom(project)} where ${project.organizationId} = ${person.organizationId} and ${project.id} = (case when ${a}.kind = 'publish' then (select ${item.projectId} from ${aliasedFrom(item)} where ${item.id} = ${a}.target_id) when ${a}.kind = 'install' then ${a}.target_id else (select ${about.projectId} from ${aliasedFrom(about)} where ${about.id} = ${a}.target_id) end))`,
        ),
      })
    return rows[0] ?? null
  }

  async cancel(person: AssistantPerson, id: string, now: string): Promise<boolean> {
    const a = this.t.assistantActions
    const rows = await this.db
      .update(a)
      .set({ status: 'cancelled', pressedAt: now })
      .where(this.waiting(person, id))
      .returning({ id: a.id })
    return rows.length > 0
  }

  async withdraw(turnId: string, targetId: string, kind: AssistantActionKind): Promise<void> {
    const a = this.t.assistantActions
    await this.db
      .update(a)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(a.turnId, turnId),
          eq(a.targetId, targetId),
          eq(a.kind, kind),
          eq(a.status, 'waiting'),
        ),
      )
  }

  async settle(id: string, status: 'done' | 'failed', result: string): Promise<void> {
    const a = this.t.assistantActions
    await this.db
      .update(a)
      .set({ status, result })
      .where(and(eq(a.id, id), eq(a.status, 'working')))
  }

  async get(person: AssistantPerson, id: string, now: string): Promise<AssistantActionRow | null> {
    const a = this.t.assistantActions
    const { stale, ...fields } = actionFields(this.dialect, this.t, a, now)
    const rows = await this.db
      .select({
        ...fields,
        stale: fieldOf(stale),
        createdAt: a.createdAt,
        pressedAt: a.pressedAt,
      })
      .from(a)
      .where(and(eq(a.id, id), turnOf(this.t, person, a.turnId)))
      .limit(1)
    return rows[0] ? readActionRow(rows[0]) : null
  }

  /** Only the newest message's buttons count: a page left open may still show an older one. */
  private waiting(person: AssistantPerson, id: string): SQL {
    const { assistantActions: a, assistantTurns } = this.t
    const turn = aliasedTable(assistantTurns, 'wtn')
    const later = aliasedTable(assistantTurns, 'wln')
    return and(
      eq(a.id, id),
      eq(a.status, 'waiting'),
      turnOf(this.t, person, sql`${a}.turn_id`),
      sql`not exists (select 1 from ${aliasedFrom(turn)} inner join ${aliasedFrom(later)} on ${later.chatId} = ${turn.chatId} and ${later.seq} > ${turn.seq} where ${turn.id} = ${a}.turn_id)`,
    )!
  }
}
