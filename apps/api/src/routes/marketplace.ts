import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import { recordAudit } from '../lib/audit.js'
import { createLogger } from '../lib/logger.js'
import { RegistryBundleError } from '../lib/remote-node-registry.js'
import { joinCatalog, type CatalogEntry } from '../lib/marketplace-catalog.js'
import type { AppEnv } from '../types.js'

const log = createLogger('marketplace')

const ALREADY_INSTALLED = 'Node already installed'
const NOT_INSTALLED = 'Node not installed'

/**
 * The registry's nodes joined with the org's installs (and how many workflows
 * use each, from one statement), and the registry chosen while running. A
 * registry it can't reach is a 503 the pages read as "can't reach the
 * registry"; installed nodes keep working.
 */
export async function readCatalog(
  c: Context<AppEnv>,
): Promise<
  { catalog: CatalogEntry[]; chosenRegistry: string | null } | { error: string; status: 503 }
> {
  const remoteRegistry = c.get('remoteNodeRegistry')
  if (!remoteRegistry) return { error: 'Node registry not configured', status: 503 }
  const [fetched, installed, chosen] = await Promise.all([
    fromRegistry(() => remoteRegistry.getIndex()),
    c.get('db').listNodeUsage(c.get('organizationId')),
    c.get('policy').registryUrl(),
  ])
  if ('refusal' in fetched) return { error: fetched.refusal, status: 503 }
  // A registry chosen while running (over the configured one) is named on the
  // page: its code reaches every organization that installs from it.
  const chosenRegistry = chosen ? chosen.replace(/^https:\/\//, '') : null
  return { catalog: joinCatalog(fetched.value, installed), chosenRegistry }
}

/**
 * What the registry answered, or the sentence to answer with when it couldn't
 * hand over something usable (unreachable, invalid, not matching its index);
 * the detail goes to the log. Any other error is the server's own and throws.
 */
async function fromRegistry<T>(
  work: () => Promise<T>,
): Promise<{ value: T } | { refusal: string }> {
  try {
    return { value: await work() }
  } catch (err) {
    if (!(err instanceof RegistryBundleError)) throw err
    log.warn('Registry refused', { detail: err.detail })
    return { refusal: err.message }
  }
}

const nodeIdSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z][a-z0-9_-]*$/, 'Invalid node ID')

const versionSchema = z
  .string()
  .max(50)
  .regex(/^\d+\.\d+\.\d+$/, 'Invalid version (expected semver)')

const installSchema = z.object({
  nodeId: nodeIdSchema,
  version: versionSchema.optional(),
})

const uninstallSchema = z.object({
  nodeId: nodeIdSchema,
})

const updateSchema = z.object({
  nodeId: nodeIdSchema,
  version: versionSchema.optional(),
})

export const marketplace = new Hono<AppEnv>()

marketplace.get('/installed', zValidator('query', paginationQuerySchema), async (c) => {
  const organizationId = c.get('organizationId')
  const db = c.get('db')
  const { cursor, limit } = c.req.valid('query')
  const result = await db.listInstalledNodes(organizationId, { cursor, limit })
  return c.json({
    ...result,
    data: result.data.map((node) => ({
      id: node.id,
      nodeId: node.nodeId,
      version: node.version,
      installedBy: node.installedBy,
      installedAt: node.installedAt,
      updatedAt: node.updatedAt,
    })),
  })
})

marketplace.get('/', async (c) => {
  const read = await readCatalog(c)
  if ('error' in read) return c.json({ error: read.error }, read.status)
  const nodes = read.catalog.map(({ node, own, inRegistry }) => ({
    ...node,
    installed: own !== undefined,
    installedVersion: own?.version ?? null,
    // Workflows using it in their current version; null when not installed.
    usage: own?.usage ?? null,
    inRegistry,
  }))
  return c.json({ nodes, chosenRegistry: read.chosenRegistry })
})

marketplace.get('/:nodeId', async (c) => {
  const remoteRegistry = c.get('remoteNodeRegistry')
  if (!remoteRegistry) return c.json({ error: 'Node registry not configured' }, 503)

  const fetched = await fromRegistry(() => remoteRegistry.getIndex())
  if ('refusal' in fetched) return c.json({ error: fetched.refusal }, 503)
  const node = fetched.value.nodes.find((n) => n.id === c.req.param('nodeId'))
  if (!node) return c.json({ error: 'Node not found in registry' }, 404)

  const organizationId = c.get('organizationId')
  const db = c.get('db')
  const installedVersion = await db.getInstalledNodeVersion(organizationId, node.id)

  return c.json({
    ...node,
    installed: installedVersion !== null,
    installedVersion,
  })
})

marketplace.post('/install', zValidator('json', installSchema), async (c) => {
  const remoteRegistry = c.get('remoteNodeRegistry')
  if (!remoteRegistry) return c.json({ error: 'Node registry not configured' }, 503)

  const organizationId = c.get('organizationId')
  const userId = c.get('userId')
  const db = c.get('db')
  const { nodeId, version } = c.req.valid('json')

  // Asked first so an installed node costs no registry fetch; the insert itself decides.
  if ((await db.getInstalledNodeVersion(organizationId, nodeId)) !== null) {
    return c.json({ error: ALREADY_INSTALLED }, 409)
  }

  // The registry, not this request, is at fault: a bad gateway, with its reason.
  const fetchedIndex = await fromRegistry(() => remoteRegistry.getIndex())
  if ('refusal' in fetchedIndex) return c.json({ error: fetchedIndex.refusal }, 502)
  const nodeEntry = fetchedIndex.value.nodes.find((n) => n.id === nodeId)
  if (!nodeEntry) return c.json({ error: 'Node not found in registry' }, 404)

  const targetVersion = version ?? nodeEntry.latest
  if (!nodeEntry.versions.some((v) => v.version === targetVersion)) {
    return c.json({ error: `Version ${targetVersion} not found` }, 404)
  }

  const fetched = await fromRegistry(() => remoteRegistry.getNodeBundle(nodeId, targetVersion))
  if ('refusal' in fetched) return c.json({ error: fetched.refusal }, 502)
  const bundle = fetched.value

  const installed = await db.installNode({
    id: nanoid(),
    organizationId,
    nodeId,
    version: targetVersion,
    bundle: JSON.stringify(bundle),
    installedBy: userId,
  })
  // Installed by another request while this one was fetching the bundle.
  if (!installed) return c.json({ error: ALREADY_INSTALLED }, 409)
  await recordAudit(c, {
    event: 'node.install',
    facts: { name: nodeEntry.name, version: targetVersion },
  })

  return c.json(installed, 201)
})

marketplace.post('/uninstall', zValidator('json', uninstallSchema), async (c) => {
  const organizationId = c.get('organizationId')
  const db = c.get('db')
  const { nodeId } = c.req.valid('json')

  const removed = await db.uninstallNode(organizationId, nodeId)
  if (!removed) return c.json({ error: NOT_INSTALLED }, 404)

  await recordAudit(c, {
    event: 'node.uninstall',
    facts: { name: removed.name ?? nodeId, version: removed.version },
  })
  return c.json({ ok: true })
})

marketplace.post('/update', zValidator('json', updateSchema), async (c) => {
  const remoteRegistry = c.get('remoteNodeRegistry')
  if (!remoteRegistry) return c.json({ error: 'Node registry not configured' }, 503)

  const organizationId = c.get('organizationId')
  const db = c.get('db')
  const { nodeId, version } = c.req.valid('json')

  const installedVersion = await db.getInstalledNodeVersion(organizationId, nodeId)
  if (installedVersion === null) return c.json({ error: NOT_INSTALLED }, 404)

  // The registry, not this request, is at fault: a bad gateway, with its reason.
  const fetchedIndex = await fromRegistry(() => remoteRegistry.getIndex())
  if ('refusal' in fetchedIndex) return c.json({ error: fetchedIndex.refusal }, 502)
  const nodeEntry = fetchedIndex.value.nodes.find((n) => n.id === nodeId)
  if (!nodeEntry) return c.json({ error: 'Node not found in registry' }, 404)

  const targetVersion = version ?? nodeEntry.latest
  if (!nodeEntry.versions.some((v) => v.version === targetVersion)) {
    return c.json({ error: `Version ${targetVersion} not found` }, 404)
  }

  if (installedVersion === targetVersion) {
    return c.json({ error: 'Already on this version' }, 409)
  }

  const fetched = await fromRegistry(() => remoteRegistry.getNodeBundle(nodeId, targetVersion))
  if ('refusal' in fetched) return c.json({ error: fetched.refusal }, 502)
  const bundle = fetched.value

  const updated = await db.updateInstalledNodeBundle(organizationId, nodeId, {
    version: targetVersion,
    bundle: JSON.stringify(bundle),
  })
  // Uninstalled by another request while this one was fetching the bundle.
  if (!updated) return c.json({ error: NOT_INSTALLED }, 404)
  await recordAudit(c, {
    event: 'node.update',
    facts: { name: nodeEntry.name, fromVersion: installedVersion, version: targetVersion },
  })

  return c.json(updated)
})
