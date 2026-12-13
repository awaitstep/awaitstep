import { sql } from 'drizzle-orm'
import { pgTable, text, uniqueIndex, index } from 'drizzle-orm/pg-core'
import { isoTimestamp } from './iso-timestamp.js'
import { workflows } from './workflows.js'
import { connections } from './connections.js'

export const deploymentConfigs = pgTable(
  'deployment_configs',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    config: text('config').notNull(),
    updatedAt: isoTimestamp('updated_at')
      .notNull()
      .default(sql`now()`),
    updatedBy: text('updated_by'),
  },
  (table) => [
    uniqueIndex('idx_deployment_configs_workflow_connection').on(
      table.workflowId,
      table.connectionId,
    ),
    // A deleted account takes its settings with it: found here.
    index('idx_deployment_configs_connection').on(table.connectionId),
  ],
)
