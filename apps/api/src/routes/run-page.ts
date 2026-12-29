import { Hono } from 'hono'
import { isCallRun, type RunPage, type RunPageRun, type RunPageState } from '@awaitstep/ir'
import type { RunPageRow } from '@awaitstep/db'
import { runStepExtrasRecord } from '../lib/run-records.js'
import { runView, runPageSteps, runStepExtras } from '../lib/run-view-read.js'
import { libraryReachOf } from '../middleware/auth.js'
import type { AppEnv } from '../types.js'
import { offeredNodes } from './item-nodes.js'

// A run's own page (26a–26c). Session only, like the rest of the item's page:
// no access key is mapped here (`/workflows/:id/runs/…` is theirs), so these can
// change with the page.

export const runPage = new Hono<AppEnv>()

/** A function's run is a call; so is a workflow request its own handler answered without starting one. */
function isCall(kind: string, run: Pick<RunPageRow, 'instanceId' | 'trigger'>): boolean {
  return kind === 'script' || isCallRun(run)
}

function runOf(row: RunPageRow, call: boolean, kind = 'workflow'): RunPageRun {
  const { account } = row
  return {
    id: row.id,
    instanceId: row.instanceId,
    status: row.status,
    output: row.output,
    error: row.error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    versionNumber: row.versionNumber,
    trigger: row.trigger,
    hasParams: row.hasParams,
    connectionId: row.connectionId,
    durationMs: row.durationMs,
    isCall: call,
    ...(call && { responseStatus: row.responseStatus }),
    // A function is called again over HTTP; a workflow's run starts again without it.
    ...(kind === 'script' && { httpOff: row.httpOff, noUrl: row.noUrl }),
    // Named while the project has it or the workflow is live on it; its account id only for the first.
    account: account && { name: account.name, suffix: account.accountSuffix },
  }
}

/**
 * Everything the page opens on, in one answer: the run with its account, its
 * steps, and the graph it took with what its nodes are. Read once; `…/state`
 * and the stream carry what moves after.
 */
runPage.get('/:workflowId/page/runs/:runId', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')!
  const runId = c.req.param('runId')
  const organizationId = c.get('organizationId')

  if (workflow.kind === 'script') {
    // A function is called again over HTTP: whether its account still answers is read with the run.
    const row = await db.getRunPage(runId, workflow.id, organizationId, workflow.projectId, {
      httpOff: true,
    })
    if (!row) return c.json({ error: 'Run not found' }, 404)
    return c.json({ run: runOf(row, true, workflow.kind) } satisfies RunPage)
  }

  const [row, steps, graph] = await Promise.all([
    db.getRunPage(runId, workflow.id, organizationId, workflow.projectId),
    runPageSteps(db, runId, workflow.id),
    db.getItemRunGraph(workflow.id, runId, libraryReachOf(c)),
  ])
  if (!row) return c.json({ error: 'Run not found' }, 404)
  if (isCall(workflow.kind, row)) return c.json({ run: runOf(row, true) } satisfies RunPage)

  const base = c.get('nodeRegistry')
  const own = graph.types.flatMap((type) => base?.registry.get(type) ?? [])
  const page: RunPage = {
    run: runOf(row, false),
    steps,
    graph: { ir: graph.ir, nodes: offeredNodes(base, graph, own) },
  }
  return c.json(page)
})

/** What moves while the page is open, for when its stream is not: one poll, the stream's own shape. */
runPage.get('/:workflowId/page/runs/:runId/state', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')!
  const runId = c.req.param('runId')
  const state = await runView(db, runId, workflow.id)
  if (!state) return c.json({ error: 'Run not found' }, 404)
  return c.json(state satisfies RunPageState)
})

/** A selected step's output and tries. */
runPage.get('/:workflowId/page/runs/:runId/steps/:stepId', async (c) => {
  const extras = await runStepExtras(
    c.get('db'),
    c.req.param('stepId'),
    c.req.param('runId'),
    c.get('workflow')!.id,
  )
  if (!extras) return c.json({ error: 'Step not found' }, 404)
  return c.json(runStepExtrasRecord(extras))
})

/** The payload the run was started with, read when it is opened. */
runPage.get('/:workflowId/page/runs/:runId/payload', async (c) => {
  const row = await c.get('db').getRunParams(c.req.param('runId'), c.get('workflow')!.id)
  if (!row) return c.json({ error: 'Run not found' }, 404)
  return c.json({ params: row.params === null ? null : (JSON.parse(row.params) as unknown) })
})
