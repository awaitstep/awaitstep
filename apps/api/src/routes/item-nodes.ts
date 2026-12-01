import { Hono } from 'hono'
import { z } from 'zod'
import {
  CUSTOM_NODE_TYPE_PREFIX,
  bundledNodeDefinitions,
  type ItemCodeChanges,
  type ItemNodes,
  type ItemPlacedNodes,
  type NodeDefinition,
} from '@awaitstep/ir'
import type { ItemNodesRow } from '@awaitstep/db'
import { customNodeEntry, customNodeTemplates } from '../lib/custom-node-entries.js'
import { graphHash } from '../lib/graph-hash.js'
import type { AppNodeRegistry } from '../lib/node-registry.js'
import { zValidator } from '../lib/validation.js'
import { libraryReachOf } from '../middleware/auth.js'
import type { AppEnv } from '../types.js'

// The nodes an item's editor draws, offers and generates with, and what its
// Code view polls. Session only, like the rest of the item's page: no API key
// is mapped here (`/nodes` and `/custom-nodes` are theirs).

export const itemNodes = new Hono<AppEnv>()

/** The most node types one templates read names; a graph places far fewer kinds. */
const MAX_TYPES = 100

const id = z
  .string()
  .max(160)
  .refine((value) => !value.includes('\0'), 'Invalid id')

/** Built-in nodes: the editor has their definitions in its own bundle. */
const BUNDLED = new Set(bundledNodeDefinitions.map((definition) => definition.id))

/**
 * The instance's own nodes with the installed ones laid over them. An
 * extension's node keeps its id, as in a deploy's registry.
 */
function offeredNodes(
  base: AppNodeRegistry | undefined,
  row: ItemNodesRow,
  own: readonly NodeDefinition[],
): ItemNodes {
  const nodes = new Map(
    own.filter((node) => !BUNDLED.has(node.id)).map((node) => [node.id, node] as const),
  )
  for (const installed of row.installed as unknown as NodeDefinition[]) {
    if (!base?.reserved?.has(installed.id)) nodes.set(installed.id, installed)
  }
  return {
    nodes: [...nodes.values()],
    custom: row.custom.flatMap((node) => customNodeEntry(node) ?? []),
  }
}

itemNodes.get(
  '/:workflowId/page/nodes/placed',
  zValidator('query', z.object({ version: id.optional() })),
  async (c) => {
    const { version } = c.req.valid('query')
    const row = await c
      .get('db')
      .getItemPlacedNodes(c.get('workflow')!.id, version || null, libraryReachOf(c))
    const base = c.get('nodeRegistry')
    const own = row.types.flatMap((type) => base?.registry.get(type) ?? [])
    const placed: ItemPlacedNodes = { types: row.types, ...offeredNodes(base, row, own) }
    return c.json(placed)
  },
)

itemNodes.get('/:workflowId/page/nodes', async (c) => {
  const row = await c.get('db').getItemNodes(c.get('workflow')!.id, libraryReachOf(c))
  const base = c.get('nodeRegistry')
  return c.json(offeredNodes(base, row, base?.registry.getAll() ?? []))
})

itemNodes.get(
  '/:workflowId/page/nodes/templates',
  zValidator('query', z.object({ types: z.string().max(MAX_TYPES * 160) })),
  async (c) => {
    const types = [...new Set(c.req.valid('query').types.split(',').filter(Boolean))]
    if (types.length > MAX_TYPES || types.some((type) => !id.safeParse(type).success)) {
      return c.json({ error: `Name at most ${MAX_TYPES} node types` }, 400)
    }
    const isCustom = (type: string) => type.startsWith(CUSTOM_NODE_TYPE_PREFIX)
    const nodeIds = types.filter((type) => !isCustom(type))
    const itemIds = types
      .filter(isCustom)
      .map((type) => type.slice(CUSTOM_NODE_TYPE_PREFIX.length))
      .filter(Boolean)
    const row = await c
      .get('db')
      .getItemNodeTemplates(c.get('workflow')!.id, { nodeIds, itemIds }, libraryReachOf(c))
    const base = c.get('nodeRegistry')
    // A node id may be any string, `__proto__` included.
    const templates: Record<string, Record<string, string>> = Object.create(null)
    for (const nodeId of nodeIds) {
      if (base && Object.hasOwn(base.templates, nodeId)) templates[nodeId] = base.templates[nodeId]!
    }
    for (const { nodeId, templates: byProvider } of row.installed) {
      if (base?.reserved?.has(nodeId)) continue
      templates[nodeId] = Object.fromEntries(
        Object.entries(byProvider).filter((entry): entry is [string, string] => !!entry[1]),
      )
    }
    Object.assign(templates, customNodeTemplates(row.custom))
    return c.json(templates)
  },
)

itemNodes.get(
  '/:workflowId/page/code/changes',
  zValidator('query', z.object({ known: id.optional() })),
  async (c) => {
    const row = await c
      .get('db')
      .getItemCodeChanges(c.get('workflow')!.id, c.req.valid('query').known || null)
    const changes: ItemCodeChanges = {
      files: row.files,
      version: row.version && {
        id: row.version.id,
        stamp: row.version.stamp,
        graphHash: row.version.ir === null ? null : graphHash(row.version.ir),
      },
    }
    return c.json(changes)
  },
)

itemNodes.get('/:workflowId/page/code/graph/:versionId', async (c) => {
  const versionId = id.safeParse(c.req.param('versionId'))
  if (!versionId.success) return c.json({ error: 'Not found' }, 404)
  const ir = await c.get('db').getItemGraph(c.get('workflow')!.id, versionId.data)
  return ir === null
    ? c.json({ error: 'Not found' }, 404)
    : c.body(ir, 200, { 'Content-Type': 'application/json' })
})
