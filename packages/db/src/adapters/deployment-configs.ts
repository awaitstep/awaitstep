import { eq, and, or, sql } from 'drizzle-orm'
import type { DeploymentConfig } from '../types.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export class DeploymentConfigsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private dialect: 'sqlite' | 'pg',
  ) {}

  /** Whether any of the workflow's stored deploy settings holds a non-empty list under one of `keys`: one statement however many keys. */
  async hasListSetting(workflowId: string, keys: readonly string[]): Promise<boolean> {
    if (keys.length === 0) return false
    const filled = keys.map((key) => {
      const length =
        this.dialect === 'pg'
          ? sql`json_array_length(case when json_typeof((${this.table.config})::json->${key}) = 'array' then (${this.table.config})::json->${key} else '[]'::json end)`
          : sql`json_array_length(${this.table.config}, '$.' || ${key})`
      return sql`${length} > 0`
    })
    const rows = await this.db
      .select({ one: sql`1` })
      .from(this.table)
      .where(and(eq(this.table.workflowId, workflowId), or(...filled)))
      .limit(1)
    return rows.length > 0
  }

  async get(workflowId: string, connectionId: string): Promise<DeploymentConfig | null> {
    const rows = await this.db
      .select()
      .from(this.table)
      .where(and(eq(this.table.workflowId, workflowId), eq(this.table.connectionId, connectionId)))
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * Stores the workflow's settings for that account, over the ones it has.
   * `id` is used only when the pair has no row yet: a stored row keeps its own.
   */
  async upsert(data: {
    id: string
    workflowId: string
    connectionId: string
    provider: string
    config: string
    updatedBy?: string
    replaces?: string | null
  }): Promise<boolean> {
    const now = new Date().toISOString()
    // What the caller merged over: the settings it read, or none (null). Anything else stored by now
    // is another save's, and writing over it would lose that save's part.
    const unchanged =
      data.replaces === undefined
        ? undefined
        : data.replaces === null
          ? sql`1 = 0`
          : eq(this.table.config, data.replaces)
    const written: { id: string }[] = await this.db
      .insert(this.table)
      .values({
        id: data.id,
        workflowId: data.workflowId,
        connectionId: data.connectionId,
        provider: data.provider,
        config: data.config,
        updatedAt: now,
        updatedBy: data.updatedBy ?? null,
      })
      .onConflictDoUpdate({
        target: [this.table.workflowId, this.table.connectionId],
        set: {
          provider: data.provider,
          config: data.config,
          updatedAt: now,
          updatedBy: data.updatedBy ?? null,
        },
        setWhere: unchanged,
      })
      .returning({ id: this.table.id })
    return written.length > 0
  }

  async listByWorkflow(workflowId: string): Promise<DeploymentConfig[]> {
    return this.db.select().from(this.table).where(eq(this.table.workflowId, workflowId))
  }
}
