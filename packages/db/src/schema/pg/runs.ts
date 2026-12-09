import { sql } from 'drizzle-orm'
import { pgTable, bigint, integer, text, index, uniqueIndex } from 'drizzle-orm/pg-core'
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
    // What the run's own tracker (a part of its deployed Worker) has said of it. All zero and null for a run no
    // tracker reports. Times are the tracker's, in milliseconds.
    // Which tracker: its clock when it first saw the run. A higher one takes over from a lower one.
    generation: bigint('generation', { mode: 'number' }).notNull().default(0),
    // The platform's creation time for the instance: another under the same id is another run.
    instanceAt: bigint('instance_at', { mode: 'number' }).notNull().default(0),
    // The tracker's revision of the run's own fields as stored: an older one changes nothing.
    runRev: integer('run_rev').notNull().default(0),
    // The tracker's revision of the run as a whole (its steps included) the stored record is at: it moves
    // with every delivery that brings something, so a page knows when to read the steps again.
    stepsRev: integer('steps_rev').notNull().default(0),
    // What the run's deliveries have said of its steps in all: how many rows, and the characters of their
    // names, outputs, and errors and tries. Each is at least what its steps hold, so a delivery that keeps
    // one within its limit fits without the steps being read. Null on a run from before these were kept,
    // and on any row written without them (there is no default): its steps are counted, as every run's were.
    stepsSaid: integer('steps_said'),
    stepNamesSaid: integer('step_names_said'),
    stepOutputsSaid: integer('step_outputs_said'),
    stepDetailsSaid: integer('step_details_said'),
    // When the stored status was established, and when a button last set it: a status from before a press
    // does not undo the press.
    statusAt: bigint('status_at', { mode: 'number' }).notNull().default(0),
    controlAt: bigint('control_at', { mode: 'number' }).notNull().default(0),
    // When the tracker last heard from the run or the platform. Null: no tracker reports this run.
    heardAt: bigint('heard_at', { mode: 'number' }),
    // When the run's code first ran and when it ended (ISO), and who said it ended ('workflow' | 'platform').
    startedAt: text('started_at'),
    endedAt: text('ended_at'),
    endedBy: text('ended_by'),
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
    // A deleted version clears itself off its runs (the foreign key's set null): found here, not by
    // reading every run there is.
    index('idx_workflow_runs_version').on(table.versionId),
    // Every run by age: what the retention purge deletes from the old end of.
    index('idx_workflow_runs_created').on(table.createdAt),
    // The runs still going, by age: the hourly "not heard from" sweep reads these and no others. The
    // condition is the sweep's own, written the same way, so the planner can tell the index serves it.
    index('idx_workflow_runs_open')
      .on(table.createdAt)
      .where(sql`status not in ('complete', 'errored', 'terminated', 'lost')`),
    // One run per instance of a workflow on an account: two requests that start
    // the same instance at once record it once. The account leads, so a deleted
    // account also finds its runs here (its foreign key's set null) without an
    // index of its own, which every run would pay a write for.
    uniqueIndex('uq_workflow_runs_instance').on(
      table.connectionId,
      table.workflowId,
      table.instanceId,
    ),
  ],
)
