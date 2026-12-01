import { Hono } from 'hono'
import { CUSTOM_NODE_TYPE_PREFIX } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'
import { customNodeEntry, customNodeTemplates } from '../lib/custom-node-entries.js'
import { libraryReachOf } from '../middleware/auth.js'

export const workflowCustomNodes = new Hono<AppEnv>()

/**
 * The custom nodes this workflow can place: its workspace's and its
 * project's published nodes, each at its latest version. The workflow
 * route's access check found the workflow; its reach is read from its row.
 */
workflowCustomNodes.get('/:workflowId/custom-nodes', async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const nodes = await c.get('db').listWorkflowCustomNodes(workflow.id, libraryReachOf(c))
  return c.json(nodes.flatMap((node) => customNodeEntry(node) ?? []))
})

/** The most node types one templates read names; a graph places far fewer kinds. */
export const MAX_TEMPLATE_TYPES = 100

/**
 * The `custom:<itemId>` types named in `?types=` (comma-separated), as item
 * ids, or null when there are more than one read takes.
 */
function requestedItemIds(raw: string | undefined): string[] | null {
  const ids = new Set<string>()
  for (const type of (raw ?? '').split(',')) {
    const trimmed = type.trim()
    if (
      trimmed.startsWith(CUSTOM_NODE_TYPE_PREFIX) &&
      trimmed.length > CUSTOM_NODE_TYPE_PREFIX.length
    ) {
      ids.add(trimmed.slice(CUSTOM_NODE_TYPE_PREFIX.length))
    }
  }
  return ids.size > MAX_TEMPLATE_TYPES ? null : [...ids]
}

/**
 * The templates of the custom nodes named in `?types=`, by node type, as
 * `GET /nodes/templates` serves the registry's. Only nodes the listing
 * would return come back (same reach, same manifest check); the code preview names the
 * types its graph places, so it is sent no other node's code.
 */
workflowCustomNodes.get('/:workflowId/custom-nodes/templates', async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const itemIds = requestedItemIds(c.req.query('types'))
  if (itemIds === null) {
    return c.json({ error: `Name at most ${MAX_TEMPLATE_TYPES} node types` }, 400)
  }
  const rows = await c
    .get('db')
    .listWorkflowCustomNodeTemplates(workflow.id, itemIds, libraryReachOf(c))
  return c.json(customNodeTemplates(rows))
})
