import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantModelRow,
  AssistantModelSecrets,
  AssistantModelWrite,
} from '../assistant-types.js'
import { modelColumns, modelFields, openModel, toModelRow } from '../adapters/assistant-settings.js'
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

  async forUse(): Promise<AssistantModelSecrets | null> {
    const m = this.table()
    const rows = await this.db
      .select({
        provider: m.provider,
        model: m.model,
        address: m.address,
        key: m.key,
        revision: m.revision,
      })
      .from(m)
      .where(eq(m.id, ROW))
      .limit(1)
    return openModel(this.crypto, rows[0])
  }

  async get(ownerId: string): Promise<AssistantModelRow | null> {
    const m = this.table()
    const u = (this.dialect === 'pg' ? pgCore : sqliteCore).user as typeof sqliteCore.user
    const rows = await this.db
      .select(modelFields(m, u))
      .from(m)
      .leftJoin(u, eq(u.id, m.keySetBy))
      .where(and(eq(m.id, ROW), this.owns(ownerId)))
      .limit(1)
    return toModelRow(rows[0])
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
