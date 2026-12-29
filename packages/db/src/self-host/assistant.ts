import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantModelRow,
  AssistantModelSecrets,
  AssistantModelWrite,
} from '../assistant-types.js'
import {
  modelColumns,
  modelFields,
  openModel,
  secretFields,
  toModelRow,
} from '../adapters/assistant-settings.js'
import { insertWhere } from '../adapters/insert-where.js'
import { aliasedFrom, type Dialect } from '../adapters/json-array.js'
import type { TokenCrypto } from '../crypto.js'
import * as pgCore from '../schema/pg/index.js'
import * as sqliteCore from '../schema/sqlite/index.js'
import * as pgInstance from './schema/pg.js'
import * as sqliteInstance from './schema/sqlite.js'

/** The model's one row. */
const ROW = 'instance'

/**
 * The model every organization's Assistant uses until it connects its own.
 * `forUse` is the server's; what a person reads and changes names them, and
 * every statement finds nothing once they own the instance no more.
 */
export class InstanceAssistant {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- either dialect's drizzle instance
    private db: any,
    private dialect: Dialect,
    private crypto?: TokenCrypto,
  ) {}

  /** None while it is turned off. */
  async forUse(): Promise<AssistantModelSecrets | null> {
    return this.withKey(eq(this.table().off, false))
  }

  /** On or off, to test an edit of it with. */
  async forEdit(ownerId: string): Promise<AssistantModelSecrets | null> {
    return this.withKey(this.owns(ownerId))
  }

  async get(ownerId: string): Promise<(AssistantModelRow & { off: boolean }) | null> {
    const m = this.table()
    const rows = await this.db
      .select({ off: m.off, ...modelFields(m) })
      .from(m)
      .where(and(eq(m.id, ROW), this.owns(ownerId)))
      .limit(1)
    const model = toModelRow(rows[0])
    return model && { ...model, off: rows[0].off }
  }

  /** False when it changed since `opened`, or they own the instance no more. */
  async save(ownerId: string, write: AssistantModelWrite): Promise<boolean> {
    const m = this.table()
    const columns = await modelColumns(this.crypto, write)
    if (write.opened === null) {
      const { user } = this.dialect === 'pg' ? pgCore : sqliteCore
      const taken = sql`exists (select 1 from ${m} where ${m.id} = ${ROW})`
      return insertWhere(
        this.db,
        m,
        { id: ROW, keySetAt: write.now, ...columns },
        user,
        sql`${user.id} = ${ownerId} and ${this.owns(ownerId)} and not ${taken}`,
      )
    }
    const rows = await this.db
      .update(m)
      .set(columns)
      .where(and(eq(m.id, ROW), eq(m.revision, write.opened), this.owns(ownerId)))
      .returning({ id: m.id })
    return rows.length > 0
  }

  async remove(ownerId: string, opened: string): Promise<boolean> {
    const m = this.table()
    const rows = await this.db
      .delete(m)
      .where(and(eq(m.id, ROW), eq(m.revision, opened), this.owns(ownerId)))
      .returning({ id: m.id })
    return rows.length > 0
  }

  /** Which provider that is; its key and models stay. Null when there is none, or they own the instance no more. */
  async setOff(
    ownerId: string,
    off: boolean,
  ): Promise<{ provider: string; address: string | null } | null> {
    const m = this.table()
    const rows = await this.db
      .update(m)
      .set({ off })
      .where(and(eq(m.id, ROW), this.owns(ownerId)))
      .returning({ provider: m.provider, address: m.address })
    return rows[0] ?? null
  }

  private async withKey(when: SQL): Promise<AssistantModelSecrets | null> {
    const m = this.table()
    const rows = await this.db
      .select(secretFields(m))
      .from(m)
      .where(and(eq(m.id, ROW), when))
      .limit(1)
    return openModel(this.crypto, rows[0])
  }

  private table() {
    return (this.dialect === 'pg' ? pgInstance : sqliteInstance)
      .instanceAssistant as typeof sqliteInstance.instanceAssistant
  }

  private owns(userId: string): SQL {
    const { instanceOwners } = this.dialect === 'pg' ? pgInstance : sqliteInstance
    const owner = aliasedTable(instanceOwners as typeof sqliteInstance.instanceOwners, 'ina_owner')
    return sql`exists (select 1 from ${aliasedFrom(owner)} where ${owner.userId} = ${userId})`
  }
}
