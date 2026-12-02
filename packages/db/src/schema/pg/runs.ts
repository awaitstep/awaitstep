import { sql } from 'drizzle-orm'
import { pgTable, integer, text, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { isoTimestamp } from './iso-timestamp.js'
import { workflows } from './workflows.js'
import { workflowVersions } from './versions.js'
import { connections } from './connections.js'

export const workflowRuns = pgTable(
  'workflow_runs',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    versionId: text('version_id').references(() => workflowVersions.id, {
      onDelete: 'set null',
    }),
    // The version's number, kept when the version itself is deleted.
    versionNumber: integer('version_number'),
    connectionId: text('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    instanceId: text('instance_id').notNull(),
    // The name the run was started under on the provider (the deploy's name for the workflow),
    // so a rename and redeploy later doesn't lose it. Null on runs from before it was kept.
    // How it was started ('dashboard' | 'api'), and the payload it was started with (JSON).
    // Null on runs from before they were kept.
    trigger: text('trigger'),
    params: text('params'),
    // A call's body type as sent, so Run again sends it the same way. Null means JSON.
    contentType: text('content_type'),
    // A function call's answer: its HTTP status and how long it took. Null for workflow runs.
    responseStatus: integer('response_status'),
    durationMs: integer('duration_ms'),
    deployedName: text('deployed_name'),
    status: text('status').notNull().default('queued'),
    output: text('output'),
    error: text('error'),
    // Its workflow says when it starts and ends, so it is looked at far less often: 1, and 2 once
    // it said it is over.
    reported: integer('reported').notNull().default(0),
    // When the background sync looks at it next; null is never (it ended, or its provider tells).
    checkAt: isoTimestamp('check_at'),
    // Looks in a row since it last told anything: a reported run's next one is further off.
    checkAttempts: integer('check_attempts').notNull().default(0),
    createdAt: isoTimestamp('created_at')
      .notNull()
      .default(sql`now()`),
    updatedAt: isoTimestamp('updated_at')
      .notNull()
      .default(sql`now()`),
  },
  // One workflow's runs, newest first or since a time; also serves workflow-only lookups.
  (table) => [
    index('idx_workflow_runs_workflow_created').on(table.workflowId, table.createdAt),
    // One run per instance of a workflow on an account: two requests that start
    // the same instance at once record it once.
    uniqueIndex('uq_workflow_runs_instance').on(
      table.workflowId,
      table.connectionId,
      table.instanceId,
    ),
    // The runs to look at next, longest due first. Ended runs are never in it.
    index('idx_workflow_runs_checked')
      .on(table.workflowId)
      .where(sql`check_at is not null`),
    index('idx_workflow_runs_check')
      .on(table.checkAt)
      .where(sql`check_at is not null and status not in ('complete', 'errored', 'terminated')`),
  ],
)
