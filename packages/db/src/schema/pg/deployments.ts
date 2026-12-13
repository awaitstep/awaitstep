import { sql } from 'drizzle-orm'
import { pgTable, integer, text, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { isoTimestamp } from './iso-timestamp.js'
import { workflows } from './workflows.js'
import { workflowVersions } from './versions.js'
import { connections } from './connections.js'

export const deployments = pgTable(
  'deployments',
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
    serviceName: text('service_name').notNull(),
    serviceUrl: text('service_url'),
    // The provider's name for what was deployed, which its runs are found under (a Cloudflare
    // Workflow's name). Null on rows from before it was recorded: runs there are refused, not guessed.
    deployedName: text('deployed_name'),
    // The class the deployed entry exports, as the bundle stated it: a workflow calling this one binds
    // exactly that, never one worked out from a display name. Null for a function, and on older rows.
    entryClass: text('entry_class'),
    status: text('status').notNull().default('success'),
    error: text('error'),
    configSnapshot: text('config_snapshot'),
    // Who deployed it: a user id, as workflows.created_by. Null on rows from before it was recorded.
    createdBy: text('created_by'),
    createdAt: isoTimestamp('created_at')
      .notNull()
      .default(sql`now()`),
    // When it was taken down from its account, and by whom (a user id): the row stays as history.
    takenDownAt: isoTimestamp('taken_down_at'),
    takenDownBy: text('taken_down_by'),
    // When the deploy began. Null on rows from before deploys were recorded
    // as they ran; `created_at` stays the moment it settled.
    startedAt: isoTimestamp('started_at'),
    // Who cancelled it (a user id), on a row whose status is 'cancelling' or 'cancelled'.
    cancelledBy: text('cancelled_by'),
    // When the cancel was asked for; a cancel request reads it back to know it was the one.
    cancelledAt: isoTimestamp('cancelled_at'),
  },
  (table) => [
    // One workflow's deploys, newest first: its history reads a page from the new end.
    index('idx_deployments_workflow_created').on(table.workflowId, table.createdAt),
    index('idx_deployments_workflow_version').on(table.workflowId, table.versionId),
    // A workflow's deploys on one account by state, in the order they settled: the newest
    // successful one is what is live there, found by one seek (call targets, deploy resolution).
    index('idx_deployments_workflow_connection_status').on(
      table.workflowId,
      table.connectionId,
      table.status,
      table.createdAt,
    ),
    // An account's deploys by state, in the order they settled: the accounts list counts them and
    // reads the latest, and every "still deployed with this account" check looks here.
    index('idx_deployments_connection_status').on(
      table.connectionId,
      table.status,
      table.createdAt,
    ),
    // A deleted version clears itself off its deploys (the foreign key's set null): found by
    // version, not by reading every deploy.
    index('idx_deployments_version').on(table.versionId),
    // One deploy of a workflow at a time: a second running row would be a
    // second deploy racing the first, so the index refuses it at the database.
    uniqueIndex('uq_deployments_workflow_in_flight')
      .on(table.workflowId)
      .where(sql`status in ('deploying', 'uploading', 'cancelling')`),
  ],
)
