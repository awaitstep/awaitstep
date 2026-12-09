import { pgTable, text, primaryKey, index } from 'drizzle-orm/pg-core'
import { isoTimestamp } from './iso-timestamp.js'
import { workflows } from './workflows.js'
import { connections } from './connections.js'

/**
 * What makes a deploy's report token still good: the token carries this key,
 * a later deploy going live replaces it, and taking the workflow down from
 * that account removes it. Not a secret — a token is signed, and holds it.
 */
export const runReportKeys = pgTable(
  'run_report_keys',
  {
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    createdAt: isoTimestamp('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workflowId, table.connectionId] }),
    // A deleted account takes its report keys with it: found here.
    index('idx_run_report_keys_connection').on(table.connectionId),
  ],
)
