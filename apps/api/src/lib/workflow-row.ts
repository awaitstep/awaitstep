import type { Context } from 'hono'
import type { DatabaseAdapter, Workflow, WorkflowScope } from '@awaitstep/db'
import type { AppEnv } from '../types.js'

/** Whether this is the whole row already: the scope a request holds leaves these columns out. */
function isWholeRow(workflow: WorkflowScope): workflow is Workflow {
  return 'envVars' in workflow
}

/**
 * The whole workflow row for the scope a request holds: its variables,
 * trigger code, dependencies and legacy deploy config, read by primary key.
 * A row that already carries them is handed back unread. Null when the
 * workflow was deleted since the scope read.
 */
export async function workflowRowOf(
  db: DatabaseAdapter,
  workflow: WorkflowScope,
): Promise<Workflow | null> {
  if (isWholeRow(workflow)) return workflow
  const rest = await db.getWorkflowBuildColumns(workflow.id)
  return rest ? { ...workflow, ...rest } : null
}

/**
 * The route's workflow as a whole row, read once and kept for the rest of the
 * request. Only a handler that builds, checks or answers with those columns
 * asks, and beside its other reads where it has any. Null when there is no
 * workflow on the route, or it was deleted since the scope read.
 */
export async function wideWorkflow(c: Context<AppEnv>): Promise<Workflow | null> {
  const scope = c.get('workflow')
  if (!scope) return null
  const held = c.get('workflowRow')
  if (held?.id === scope.id) return held
  const row = await workflowRowOf(c.get('db'), scope)
  if (row) c.set('workflowRow', row)
  return row
}
