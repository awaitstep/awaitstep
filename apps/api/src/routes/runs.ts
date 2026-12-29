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
import { flushTracker } from '../lib/run-flush.js'
import { ACCOUNT_DROPPED } from '../lib/run-start.js'
import { createLogger } from '../lib/logger.js'

const log = createLogger('runs')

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

// Pure DB read: a run's status and steps are saved as its tracker delivers them.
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
 * Per-step telemetry for a run, as its tracker delivered it. Ownership is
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

/** That a run moved, as it does: the stream access keys and other clients follow. */
runs.get('/:workflowId/runs/:runId/stream', runStreamRoute('signals'))

/** The run page's own: no key mapping, so it can change with the page. */
runs.get('/:workflowId/runs/:runId/live', runStreamRoute('data'))

type ControlAction = 'pause' | 'resume' | 'terminate'

/** How a call to the provider for a button went: done, the run gone from it, or not done and why. */
type Controlled = { done: true } | { gone: RunGoneError } | { failed: string }

/**
 * Pauses, resumes or terminates a run on its provider. A run the provider no longer has, and a call the
 * provider refused or never got, are answers the route gives, not a 500. The reason is in our words: the
 * provider's own text can name the account.
 */
async function controlOnProvider(
  adapter: WorkflowProvider,
  action: ControlAction,
  input: Parameters<NonNullable<WorkflowProvider['controlRun']>>[1],
): Promise<Controlled> {
  try {
    await adapter.controlRun!(action, input)
    return { done: true }
  } catch (err) {
    if (err instanceof RunGoneError) return { gone: err }
    log.error(`Provider refused to ${action} a run`, err)
    const status = (err as { status?: unknown } | null)?.status
    const label = adapter.capabilities?.label ?? adapter.name
    return {
      failed:
        typeof status === 'number'
          ? `${label} refused to ${action} the run (HTTP ${status}).`
          : `Couldn’t reach ${label} to ${action} the run.`,
    }
  }
}

const CONTROLLED_STATUS = { pause: 'paused', resume: 'running', terminate: 'terminated' } as const
const TERMINAL: ReadonlySet<string> = new Set(TERMINAL_RUN_STATUSES)

/**
 * Pause, resume or terminate a run on its provider, then record the status
 * that follows. The run, the name its workflow is known by there, and its
 * account (only when it is the organization's) come from one read. The status is
 * recorded with when the button was pressed, and the run's tracker is asked to deliver at once.
 */
const RUN_ENDED = 'The run has already ended'
/** A run whose deploy recorded no workflow name: only a dev database's, from before names were kept. */
const RUN_UNNAMED =
  'This run’s deployment has no recorded workflow name, so it can’t be found there'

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
    if (target.dropped) return c.json({ error: ACCOUNT_DROPPED }, 409)
    const { connection } = target
    if (!connection) return c.json({ error: 'Connection not found' }, 404)

    const adapter = resolveProvider(connection.provider)
    if (!adapter.controlRun) {
      return c.json({ error: `${adapter.name} does not support run control` }, 501)
    }
    // An end stands: the provider is not asked, and whatever was pressed is not written over it.
    if (TERMINAL.has(target.status)) return c.json({ error: RUN_ENDED }, 409)
    // Recorded with every successful deploy, so it is missing only for a run of a
    // deploy older than the recorded name: refuse rather than guess the name.
    if (!target.deployedName) return c.json({ error: RUN_UNNAMED }, 409)
    const controlled = await controlOnProvider(adapter, action, {
      workflowName: target.deployedName,
      instanceId: target.instanceId,
      config: {
        provider: connection.provider,
        credentials: JSON.parse(connection.credentials) as Record<string, string>,
      },
    })
    // Not done: the run is as it was, and nothing is recorded.
    if ('failed' in controlled) return c.json({ error: controlled.failed }, 502)
    // Gone from the provider: it can't be paused or resumed; a terminate stands, it has stopped.
    if ('gone' in controlled && action !== 'terminate') {
      return c.json({ error: controlled.gone.message }, 409)
    }
    // The status the button asks for is written with the moment it was pressed, so a delivery the run's
    // tracker made before then does not undo it, and the tracker is asked to look now. The run's steps and
    // its end come from the tracker; nothing is read from the provider.
    const recorded = await db.recordRunControl(target.runId, CONTROLLED_STATUS[action], Date.now())
    // It ended while the provider was asked.
    if (!recorded) return c.json({ error: RUN_ENDED }, 409)
    c.get('runInBackground')(
      flushTracker({ reports: c.get('runReports'), publicFetch: c.get('publicFetch') }, adapter, {
        organizationId: c.get('organizationId'),
        workflowId: workflow.id,
        kind: workflow.kind,
        target,
      }),
    )
    return c.json({ ok: true })
  }
}

runs.post('/:workflowId/runs/:runId/pause', controlRoute('pause'))
runs.post('/:workflowId/runs/:runId/resume', controlRoute('resume'))
runs.post('/:workflowId/runs/:runId/terminate', controlRoute('terminate'))
