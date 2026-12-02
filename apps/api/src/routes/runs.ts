import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { resolveProvider } from '../lib/provider-resolver.js'
import type { AppEnv } from '../types.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import { zValidator } from '../lib/validation.js'
import { storedSteps } from '../lib/run-view-read.js'
import { isLiveStepId, liveRunSteps, liveStepExtras } from '../lib/live-steps.js'
import type { WorkflowProvider } from '@awaitstep/codegen'
import { RunGoneError } from '@awaitstep/codegen'
import { runPageRecord, runStepExtrasRecord } from '../lib/run-records.js'
import { runStreamRoute } from './run-stream-route.js'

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

// Pure DB read — the background run-sync loop (lib/run-checks.ts) reconciles
// status and per-step telemetry from the provider; requests never block on
// provider round-trips.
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
 * Per-step telemetry for a run, synced by the background loop, or read from
 * the provider where its steps are live (then `notice` says why there are
 * none, when it has none to give). Ownership is
 * enforced inside the query (steps JOIN runs filtered by workflowId), so an
 * unknown or foreign run reads as an empty list. `coalescedInto` maps each
 * node whose code ran inside a merged step to that step's leader node, from
 * the deploy manifest — the provider reports one record per merged step,
 * and the UI needs the linkage to show members as executed.
 */
runs.get('/:workflowId/runs/:runId/steps', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  // A provider whose steps are read live answers for its own runs; nothing is stored of them.
  const live = await liveRunSteps(db, c.req.param('runId'), workflow.id, c.get('organizationId'))
  if (live) return c.json(live)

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
  const extras = isLiveStepId(stepId)
    ? await liveStepExtras(db, stepId, c.req.param('runId'), workflow.id, c.get('organizationId'))
    : await db.getRunStepExtras(stepId, c.req.param('runId'), workflow.id)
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
    await db.updateRun(target.runId, { status: CONTROLLED_STATUS[action] })
    return c.json({ ok: true })
  }
}

runs.post('/:workflowId/runs/:runId/pause', controlRoute('pause'))
runs.post('/:workflowId/runs/:runId/resume', controlRoute('resume'))
runs.post('/:workflowId/runs/:runId/terminate', controlRoute('terminate'))
