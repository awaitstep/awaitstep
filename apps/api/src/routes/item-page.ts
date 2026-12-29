import { Hono } from 'hono'
import { z } from 'zod'
import type {
  ItemDeploymentDetail,
  ItemDeployments,
  ItemHead,
  ItemLiveAccount,
  ItemOverview,
  ItemRemoval,
  ItemRuns,
  ItemRunStatus,
  ItemUnshareImpact,
  ItemVersions,
} from '@awaitstep/ir'
import { canCall } from '../lib/live-deployments.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import { callerViewer } from '../lib/call-references.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// What a workflow's or function's own page reads, one route per section and
// one statement each. Session only, and the workflow is the caller's to open
// (the router): the shapes change with the page, so no access key is mapped here.

export const itemPage = new Hono<AppEnv>()

/** The running rows a list can hold; more than a screen's worth of runs. */
const MAX_STATUS_IDS = 100

const runsQuerySchema = paginationQuerySchema.extend({
  result: z.enum(['failed']).optional(),
})

const statusesQuerySchema = z.object({
  ids: z
    .string()
    .transform((ids) => [...new Set(ids.split(',').filter(Boolean))])
    .pipe(z.array(z.string().max(128)).min(1).max(MAX_STATUS_IDS)),
})

itemPage.get('/:workflowId/page/head', async (c) => {
  const head: ItemHead | null = await c.get('db').getItemHead(c.get('workflow')!.id)
  return head ? c.json(head) : c.json({ error: 'Not found' }, 404)
})

itemPage.get('/:workflowId/page/overview', async (c) => {
  const workflow = c.get('workflow')!
  const row = await c.get('db').getItemOverview(workflow.id, new Date())
  if (!row) return c.json({ error: 'Not found' }, 404)
  // The worker's URL stays here: the page learns only that it can't be called.
  const { callTarget, ...shown } = row
  const overview: ItemOverview = {
    ...shown,
    notCallable: callTarget !== null && !canCall(callTarget.provider, callTarget.serviceUrl),
  }
  return c.json(overview)
})

itemPage.get(
  '/:workflowId/page/versions',
  zValidator('query', paginationQuerySchema),
  async (c) => {
    const page: ItemVersions = await c
      .get('db')
      .listItemVersions(c.get('workflow')!.id, c.req.valid('query'))
    return c.json(page)
  },
)

itemPage.get('/:workflowId/page/runs', zValidator('query', runsQuerySchema), async (c) => {
  const { result, ...pagination } = c.req.valid('query')
  const page: ItemRuns = await c
    .get('db')
    .listItemRuns(c.get('workflow')!.id, new Date(), pagination, { failed: result === 'failed' })
  return c.json(page)
})

itemPage.get(
  '/:workflowId/page/run-statuses',
  zValidator('query', statusesQuerySchema),
  async (c) => {
    const statuses: ItemRunStatus[] = await c
      .get('db')
      .listItemRunStatuses(c.get('workflow')!.id, c.req.valid('query').ids)
    return c.json(statuses)
  },
)

itemPage.get(
  '/:workflowId/page/deployments',
  zValidator('query', paginationQuerySchema),
  async (c) => {
    const page: ItemDeployments = await c
      .get('db')
      .listItemDeployments(c.get('workflow')!.id, c.req.valid('query'))
    return c.json(page)
  },
)

itemPage.get('/:workflowId/page/deployments/:deploymentId', async (c) => {
  const detail: ItemDeploymentDetail | null = await c
    .get('db')
    .getItemDeployment(c.get('workflow')!.id, c.req.param('deploymentId'))
  return detail ? c.json(detail) : c.json({ error: 'Not found' }, 404)
})

itemPage.get('/:workflowId/page/live', async (c) => {
  const live: ItemLiveAccount[] = await c.get('db').listItemLiveAccounts(c.get('workflow')!.id)
  return c.json(live)
})

itemPage.get('/:workflowId/page/removal', async (c) => {
  const removal: ItemRemoval | null = await c
    .get('db')
    .getItemRemoval(c.get('workflow')!.id, callerViewer(c))
  return removal ? c.json(removal) : c.json({ error: 'Not found' }, 404)
})

// Read as Unshare is pressed, never with the list: who in other workspaces
// calls it, and so whose next deploy unsharing breaks.
itemPage.get('/:workflowId/page/unshare-impact', async (c) => {
  const impact: ItemUnshareImpact = await c
    .get('db')
    .getWorkflowCallers(c.get('workflow')!.id, callerViewer(c), { otherWorkspacesOnly: true })
  return c.json(impact)
})
