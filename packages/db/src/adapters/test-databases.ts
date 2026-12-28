import { and, asc, eq } from 'drizzle-orm'
import type { TokenCrypto } from '../crypto.js'
import type { TestDatabaseWrite } from '../types.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * The databases a workflow's test sessions connect to in place of a binding
 * that only works on the provider, by the binding's name. Each value is a
 * connection string with a password in it: encrypted at rest, and read back
 * only to start a session.
 */
export class TestDatabasesAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private crypto?: TokenCrypto,
  ) {}

  /** Which bindings have one, never what it is. */
  async names(workflowId: string): Promise<string[]> {
    const rows: { binding: string }[] = await this.db
      .select({ binding: this.table.binding })
      .from(this.table)
      .where(eq(this.table.workflowId, workflowId))
      .orderBy(asc(this.table.binding))
    return rows.map((row) => row.binding)
  }

  /** The connection strings themselves, by binding: for a session's start alone. */
  async connections(workflowId: string): Promise<Record<string, string>> {
    const rows: { binding: string; connection: string }[] = await this.db
      .select({ binding: this.table.binding, connection: this.table.connection })
      .from(this.table)
      .where(eq(this.table.workflowId, workflowId))
    return Object.fromEntries(
      await Promise.all(
        rows.map(async (row) => [row.binding, await this.readable(row.connection)] as const),
      ),
    )
  }

  async set(data: TestDatabaseWrite): Promise<void> {
    const values = {
      connection: this.crypto ? await this.crypto.encrypt(data.connection) : data.connection,
      updatedAt: new Date().toISOString(),
      updatedBy: data.updatedBy,
    }
    await this.db
      .insert(this.table)
      .values({ workflowId: data.workflowId, binding: data.binding, ...values })
      .onConflictDoUpdate({ target: [this.table.workflowId, this.table.binding], set: values })
  }

  /** False when the binding had none. */
  async remove(workflowId: string, binding: string): Promise<boolean> {
    const rows = await this.db
      .delete(this.table)
      .where(and(eq(this.table.workflowId, workflowId), eq(this.table.binding, binding)))
      .returning({ binding: this.table.binding })
    return rows.length > 0
  }

  /** A value stored before the server had an encryption key is in the clear, as variables' are. */
  private async readable(value: string): Promise<string> {
    if (!this.crypto) return value
    try {
      return await this.crypto.decrypt(value)
    } catch {
      return value
    }
  }
}
