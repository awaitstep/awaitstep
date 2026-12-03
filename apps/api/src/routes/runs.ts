import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { resolveProvider } from '../lib/provider-resolver.js'
import type { AppEnv } from '../types.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import { zValidator } from '../lib/validation.js'
import { runStepExtras, storedSteps } from '../lib/run-view-read.js'
import type { WorkflowProvider } from '@awaitstep/codegen'
import { RunGoneError } from '@awaitstep/codegen'
import { TERMINAL_RUN_STATUSES } from '@awaitstep/db'
import { runPageRecord, runStepExtrasRecord } from '../lib/run-records.js'
import { runStreamRoute } from './run-stream-route.js'
import { queueEndRead } from '../lib/run-reports.js'

export const runs = new Hono<AppEnv>()

/** `result=failed` lists only the runs that failed (its Runs tab's Failed). */
const workflowRunsQuerySchema = paginationQuerySchema.extend({
  result: z.enum(['failed']).optional(),
})

runs.get('/:workflowId/runs', zValidator('query', workflowRunsQuerySchema), async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  const { cursor, limit, result: only } = c.req.valid('query')
  const result = await db.listRunsByWorkflow(
    workflow.id,
    { cursor, limit },
    { failed: only === 'failed' },
  )
  return c.json(runPageRecord(result))
})

// Pure DB read: a run's status and steps are saved as it reports and as its
// provider is read; this request never waits on the provider.
runs.get('/:workflowId/runs/:runId', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  // The workflow is checked in the read itself, and only the page's columns come back.
  const run = await db.getRunDetail(c.req.param('runId'), workflow.id)
  if (!run) return c.json({ error: 'Run not found' }, 404)
  return c.json(run)
})

/**
 * Per-step telemetry for a run, as saved when its provider was read. Ownership is
 * enforced inside the query (steps JOIN runs filtered by workflowId), so an
 * unknown or foreign run reads as an empty list.
 */
runs.get('/:workflowId/runs/:runId/steps', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  return c.json(await storedSteps(db, c.req.param('runId'), workflow.id))
})

/** The payload a run was started with; `params` is null when it had none or wasn't kept. */
runs.get('/:workflowId/runs/:runId/params', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  const row = await db.getRunParams(c.req.param('runId'), workflow.id)
  if (!row) return c.json({ error: 'Run not found' }, 404)
  return c.json({ params: row.params === null ? null : (JSON.parse(row.params) as unknown) })
})

/**
 * One step's output and tries, read when the step is selected so the list
 * stays small. The step must be that run's and the run that workflow's — one
 * statement checks both. A cut output can't be parsed, so it comes back as
 * `outputPreview` text with `outputTruncated: true` and `output: null`.
 */
runs.get('/:workflowId/runs/:runId/steps/:stepId', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  const stepId = c.req.param('stepId')
  const extras = await runStepExtras(db, stepId, c.req.param('runId'), workflow.id)
  if (!extras) return c.json({ error: 'Step not found' }, 404)
  return c.json(runStepExtrasRecord(extras))
})

/** That a run moved, as it does: the stream API keys and other clients follow. */
runs.get('/:workflowId/runs/:runId/stream', runStreamRoute('signals'))

/** The run page's own: no key mapping, so it can change with the page. */
runs.get('/:workflowId/runs/:runId/live', runStreamRoute('data'))

/**
 * Pauses, resumes or terminates a run on its provider. Answers the gone error
 * when the provider no longer has it (so the route can say so instead of a
 * 500); anything else it throws, as before.
 */
async function controlOrGone(
  adapter: WorkflowProvider,
  action: 'pause' | 'resume' | 'terminate',
  input: Parameters<NonNullable<WorkflowProvider['controlRun']>>[1],
): Promise<RunGoneError | null> {
  try {
    await adapter.controlRun!(action, input)
    return null
  } catch (err) {
    if (err instanceof RunGoneError) return err
    throw err
  }
}

const CONTROLLED_STATUS = { pause: 'paused', resume: 'running', terminate: 'terminated' } as const
const TERMINAL: ReadonlySet<string> = new Set(TERMINAL_RUN_STATUSES)

/**
 * Pause, resume or terminate a run on its provider, then record the status
 * that follows. The run, the name its workflow is known by there, and its
 * account (only when it is the organization's) come from one read.
 */
function controlRoute(action: keyof typeof CONTROLLED_STATUS) {
  return async (c: Context<AppEnv>) => {
    const db = c.get('db')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)

    const target = await db.getRunControl(
      c.req.param('runId')!,
      workflow.id,
      c.get('organizationId'),
    )
    if (!target) return c.json({ error: 'Run not found' }, 404)
    if (!target.connectionId || !target.instanceId) return c.json({ error: 'No connection' }, 400)
    const { connection } = target
    if (!connection) return c.json({ error: 'Connection not found' }, 404)

    const adapter = resolveProvider(connection.provider)
    if (!adapter.controlRun) {
      return c.json({ error: `${adapter.name} does not support run control` }, 501)
    }
    // An end stands: terminating one would set it going again, and its failure be told twice.
    if (action === 'terminate' && TERMINAL.has(target.status)) {
      return c.json({ error: 'The run has already ended' }, 409)
    }
    const gone = await controlOrGone(adapter, action, {
      workflowName: target.deployedName ?? workflow.name,
      instanceId: target.instanceId,
      config: {
        provider: connection.provider,
        credentials: JSON.parse(connection.credentials) as Record<string, string>,
      },
    })
    // Gone from the provider: it can't be paused or resumed; a terminate stands, it has stopped.
    if (gone && action !== 'terminate') return c.json({ error: gone.message }, 409)
    if (gone || action !== 'terminate') {
      await db.updateRun(target.runId, { status: CONTROLLED_STATUS[action] })
      return c.json({ ok: true })
    }
    // Stopped where it was: its steps so far are read and saved after, as a
    // reported end's are, and its end waits on that read.
    await db.updateRunFromStatus(target.runId, target.status, {
      status: 'terminated',
      endUnconfirmed: true,
    })
    if (adapter.readsTerminatedRuns) return c.json({ ok: true })
    queueEndRead(
      {
        db,
        emails: c.get('emails'),
        runInBackground: c.get('runInBackground'),
        queue: c.get('endedRuns'),
      },
      {
        runId: target.runId,
        workflowId: workflow.id,
        organizationId: c.get('organizationId'),
        connectionId: target.connectionId,
      },
    )
    return c.json({ ok: true })
  }
}

runs.post('/:workflowId/runs/:runId/pause', controlRoute('pause'))
runs.post('/:workflowId/runs/:runId/resume', controlRoute('resume'))
runs.post('/:workflowId/runs/:runId/terminate', controlRoute('terminate'))
