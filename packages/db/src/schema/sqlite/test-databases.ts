import { sqliteTable, text, primaryKey } from 'drizzle-orm/sqlite-core'
import { workflows } from './workflows.js'

export const workflowTestDatabases = sqliteTable(
  'workflow_test_databases',
  {
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    // The binding's name in the workflow, as step code reads it (`env.HYPERDRIVE`).
    binding: text('binding').notNull(),
    // The connection string test sessions use for it, encrypted: only a session's start reads it.
    connection: text('connection').notNull(),
    updatedAt: text('updated_at').notNull(),
    updatedBy: text('updated_by'),
  },
  (table) => [primaryKey({ columns: [table.workflowId, table.binding] })],
)
