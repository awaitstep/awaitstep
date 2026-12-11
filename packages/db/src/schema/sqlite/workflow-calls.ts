import { index, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { workflows } from './workflows.js'

/**
 * Which workflows and functions each one calls, rewritten from the saved
 * document on every save: a caller's rows are what its latest version calls.
 * Both sides cascade, so deleting either leaves no row behind.
 */
export const workflowCalls = sqliteTable(
  'workflow_calls',
  {
    callerWorkflowId: text('caller_workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    targetWorkflowId: text('target_workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
  },
  (table) => [
    // One row per pair however many nodes call the same target.
    primaryKey({ columns: [table.callerWorkflowId, table.targetWorkflowId] }),
    // Delete and Unshare read the callers of one target.
    index('idx_workflow_calls_target').on(table.targetWorkflowId),
  ],
)
