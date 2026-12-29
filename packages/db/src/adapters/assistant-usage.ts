import { and, desc, eq, gte, lt, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantModelUsage,
  AssistantTokens,
  AssistantTokenTotals,
  AssistantUsageStore,
  AssistantUse,
  AssistantWorkflowUsage,
} from '../assistant-types.js'
import { boundFields } from './insert-where.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

interface UsageTables {
  assistantChats: AnyTable
  assistantTurns: AnyTable
  assistantUsage: AnyTable
  assistantModels: AnyTable
  workflows: AnyTable
  projects: AnyTable
}

const COUNTED = {
  inputTokens: 'input',
  cachedTokens: 'cached',
  cacheWriteTokens: 'cacheWrites',
  outputTokens: 'output',
} as const satisfies Record<string, keyof AssistantTokens>

/** `column` with `more` added: a total nothing was added to yet is null, and adding null leaves it. */
function plus(column: AnyTable, more: SQL): SQL {
  return sql`case when ${more} is null then ${column} else coalesce(${column}, 0) + ${more} end`
}

/** The statement that adds one answer's tokens to its chat's totals. */
export function countInChat(
  tx: AnyTable,
  { assistantChats: c, assistantTurns: n }: UsageTables,
  turnId: string,
  tokens: AssistantTokens,
) {
  const known = Object.entries(COUNTED).filter(([, part]) => tokens[part] !== null)
  return tx
    .update(c)
    .set(
      Object.fromEntries(
        known.map(([key, part]) => [
          key,
          sql`coalesce(${c[key]}, 0) + ${sql.param(tokens[part], c[key])}`,
        ]),
      ),
    )
    .where(sql`${c.id} = (select ${n.chatId} from ${n} where ${n.id} = ${turnId})`)
    .returning({ id: c.id })
}

/** The statement that adds one answer to its organization's row of the day, made by the first. */
export function countInDay(
  tx: AnyTable,
  { assistantChats: c, assistantTurns: n, assistantUsage: u }: UsageTables,
  turnId: string,
  { connection, model, tokens }: AssistantUse,
  now: string,
) {
  const added = (key: string) => sql`excluded.${sql.identifier(u[key].name)}`
  return tx
    .insert(u)
    .select(
      tx
        .select({
          ...boundFields(u, {
            day: now.slice(0, 10),
            connectionId: connection.id ?? '',
            provider: connection.provider,
            model,
            name: connection.name,
            ...Object.fromEntries(
              Object.entries(COUNTED).map(([key, part]) => [key, tokens?.[part] ?? null]),
            ),
          }),
          organizationId: c.organizationId,
          workflowId: sql`coalesce(${c.workflowId}, '')`,
        })
        .from(n)
        .innerJoin(c, eq(c.id, n.chatId))
        .where(eq(n.id, turnId)),
    )
    .onConflictDoUpdate({
      target: [u.organizationId, u.day, u.connectionId, u.provider, u.model, u.workflowId],
      set: {
        name: added('name'),
        ...Object.fromEntries(Object.keys(COUNTED).map((key) => [key, plus(u[key], added(key))])),
      },
    })
    .returning({ id: u.day })
}

/** What Postgres answers for a sum is text. */
function total(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value)
}

function totals(row: Record<keyof AssistantTokenTotals, unknown>): AssistantTokenTotals {
  return { input: total(row.input), cached: total(row.cached), output: total(row.output) }
}

/** What the Assistant used, from the totals each answer is added to as it is kept. */
export class AssistantUsageAdapter implements AssistantUsageStore {
  constructor(
    private db: AnyTable,
    private t: UsageTables,
  ) {}

  async byModel(
    organizationId: string,
    since: string,
    limit: number,
  ): Promise<AssistantModelUsage[]> {
    const { assistantUsage: u, assistantModels: m } = this.t
    const rows: (Record<keyof AssistantTokenTotals, unknown> & {
      connectionId: string
      connected: string | null
      name: string
      provider: string
      model: string
    })[] = await this.db
      .select({
        connectionId: u.connectionId,
        connected: sql`max(${m.id})`,
        // What it is called now, or was last: a day is always ten characters.
        name: sql`coalesce(max(${m.name}), substr(max(${u.day} || ${u.name}), 11))`,
        provider: u.provider,
        model: u.model,
        ...this.sums(),
      })
      .from(u)
      .leftJoin(m, and(eq(m.id, u.connectionId), eq(m.organizationId, u.organizationId)))
      .where(this.from(organizationId, since))
      .groupBy(u.connectionId, u.provider, u.model)
      .orderBy(this.mostFirst(), u.connectionId, u.provider, u.model)
      .limit(limit)
    return rows.map(({ connectionId, connected, name, provider, model, ...counts }) => ({
      connectionId: connectionId || null,
      name,
      provider,
      model,
      removed: connectionId !== '' && connected === null,
      ...totals(counts),
    }))
  }

  async byWorkflow(
    organizationId: string,
    since: string,
    limit: number,
  ): Promise<AssistantWorkflowUsage[]> {
    const { assistantUsage: u, workflows: w, projects: p } = this.t
    const rows: (Record<keyof AssistantTokenTotals, unknown> & {
      workflowId: string
      name: string | null
      project: string | null
    })[] = await this.db
      .select({
        workflowId: u.workflowId,
        name: sql`max(${w.name})`,
        project: sql`max(${p.name})`,
        ...this.sums(),
      })
      .from(u)
      .leftJoin(w, eq(w.id, u.workflowId))
      .leftJoin(p, and(eq(p.id, w.projectId), eq(p.organizationId, u.organizationId)))
      .where(this.from(organizationId, since))
      .groupBy(u.workflowId)
      .orderBy(this.mostFirst(), u.workflowId)
      .limit(limit)
    return rows.map(({ workflowId, name, project, ...counts }) => ({
      workflowId: workflowId || null,
      // Moved out of the organization, it is as gone as a deleted one.
      name: project === null ? null : name,
      project,
      ...totals(counts),
    }))
  }

  async purge(before: string): Promise<number> {
    const { assistantUsage: u } = this.t
    const rows: unknown[] = await this.db
      .delete(u)
      .where(lt(u.day, before))
      .returning({ day: u.day })
    return rows.length
  }

  /** Served by the primary key, which starts with both. */
  private from(organizationId: string, since: string): SQL {
    const { assistantUsage: u } = this.t
    return and(eq(u.organizationId, organizationId), gte(u.day, since))!
  }

  private sums() {
    const { assistantUsage: u } = this.t
    return {
      input: sql`sum(${u.inputTokens})`,
      cached: sql`sum(${u.cachedTokens})`,
      output: sql`sum(${u.outputTokens})`,
    }
  }

  /** What was not counted comes last. */
  private mostFirst(): SQL {
    const { assistantUsage: u } = this.t
    return desc(sql`coalesce(sum(${u.inputTokens} + ${u.outputTokens}), -1)`)
  }
}
