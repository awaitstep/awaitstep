import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import {
  CUSTOM_NODE_TYPE_PREFIX,
  RegistryBundleError,
  bundledNodeDefinitions,
  nodeChecksum,
  nodeDefinitionSchema,
  nodeFileSchema,
  workflowFileSchema,
  type NodeDefinition,
  type Provider,
  type RegistryNodeSource,
  type RemoteNodeReader,
} from '@awaitstep/ir'
import { NODE_SCHEMA_FILE, refuseLinks } from './workflow-dir.js'

/**
 * Nodes installed in the repository, from the registry and never from the
 * instance. The lock file is committed: it names each node's version and the
 * checksum of what was installed, so everyone who works in the repository
 * gets the same node or is told that the registry's copy changed. The node
 * itself is kept in a folder that is not committed and can be fetched again.
 */

/** Committed, beside the config file. */
export const LOCK_FILE = 'awaitstep.lock.json'
/** Not committed: what `node install` can bring back. */
export const LOCAL_DIR = '.awaitstep'

const NODE_ID = /^[a-z][a-z0-9_-]{0,99}$/
const VERSION = /^\d+\.\d+\.\d+$/

const lockSchema = z.strictObject({
  version: z.literal(1),
  nodes: z.record(
    z.string().regex(NODE_ID),
    z.strictObject({
      version: z.string().regex(VERSION),
      checksum: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    }),
  ),
})

export type NodeLock = z.infer<typeof lockSchema>
export const EMPTY_LOCK: NodeLock = { version: 1, nodes: {} }

/** A lock file's text as a lock, or what is wrong with it; no file is an empty lock. */
export function parseLock(text: string | null): { lock: NodeLock } | { problem: string } {
  if (text === null) return { lock: EMPTY_LOCK }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { problem: `${LOCK_FILE} isn’t valid JSON. Restore it from git.` }
  }
  const parsed = lockSchema.safeParse(json)
  if (parsed.success) return { lock: parsed.data }
  return {
    problem: `This CLI can’t read ${LOCK_FILE}. Update the CLI, or restore the file from git.`,
  }
}

/**
 * The repository's lock file; none is an empty lock. A linked lock file is
 * refused: it would be read from, and written to, outside the repository.
 */
export async function readLock(
  configDir: string,
): Promise<{ lock: NodeLock } | { problem: string }> {
  const file = join(configDir, LOCK_FILE)
  await refuseLinks(configDir, file)
  return parseLock(await readFile(file, 'utf8').catch(() => null))
}

export async function writeLock(configDir: string, lock: NodeLock): Promise<void> {
  const file = join(configDir, LOCK_FILE)
  await refuseLinks(configDir, file)
  await writeFile(file, lockText(lock))
}

/** The lock as it is written: nodes by id, so two people's installs merge line by line. */
export function lockText(lock: NodeLock): string {
  const nodes = Object.fromEntries(
    Object.keys(lock.nodes)
      .sort()
      .map((id) => [id, lock.nodes[id]!]),
  )
  return JSON.stringify({ version: 1, nodes }, null, 2) + '\n'
}

/** `slack` or `slack@1.1.0`, as typed after `node add`. */
export function readNodeSpec(
  typed: string,
): { id: string; version?: string } | { problem: string } {
  const [id = '', version, ...more] = typed.split('@')
  if (!NODE_ID.test(id) || more.length > 0 || (version !== undefined && !VERSION.test(version))) {
    return {
      problem: `“${typed}” isn’t a node id. Type an id, or an id and version: slack or slack@1.1.0`,
    }
  }
  return version === undefined ? { id } : { id, version }
}

export type NodeOutcome =
  /** Installed now, or again after the folder was cleared. */
  | { kind: 'installed'; id: string; version: string; from?: string }
  /** Already here at this version, with the same content. */
  | { kind: 'same'; id: string; version: string }
  /** The registry does not list it, or not at this version. */
  | { kind: 'unknown'; id: string; version?: string }
  /** The registry's copy is not the one the lock file names. Nothing was written. */
  | { kind: 'differs'; id: string; version: string }
  /** The registry could not be reached, or its copy is not usable. */
  | { kind: 'failed'; id: string; version?: string; message: string }

const bundlePath = (configDir: string, id: string, version: string) =>
  join(configDir, LOCAL_DIR, 'nodes', id, version, 'bundle.json')

/** A node on this computer: its definition and its code per provider. */
export interface InstalledNode {
  definition: NodeDefinition
  templates: Partial<Record<Provider, string>>
}

/** The kept file: the registry's `node.json` exactly as it came, and the templates. */
const keptSchema = z.object({
  definition: z.unknown(),
  templates: z.record(z.string(), z.string()),
})

/**
 * The installed node a lock entry names, or null when it isn't on this
 * computer or isn't that one. The checksum is worked out from the file's
 * content every time, so a file changed after the install is not that node.
 */
export async function installedBundle(
  configDir: string,
  id: string,
  entry: NodeLock['nodes'][string],
): Promise<InstalledNode | null> {
  const file = bundlePath(configDir, id, entry.version)
  await refuseLinks(configDir, file)
  const text = await readFile(file, 'utf8').catch(() => null)
  if (text === null) return null
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const kept = keptSchema.safeParse(json)
  if (!kept.success) return null
  const templates = kept.data.templates as Partial<Record<Provider, string>>
  // A file changed by hand can hold what the checksum refuses to read: not that node either.
  const checksum = await nodeChecksum(kept.data.definition, templates).catch(() => null)
  if (checksum !== entry.checksum) return null
  const definition = nodeDefinitionSchema.safeParse(kept.data.definition)
  if (!definition.success) return null
  if (definition.data.id !== id || definition.data.version !== entry.version) return null
  return { definition: definition.data as NodeDefinition, templates }
}

/** The folder that is not committed, saying so itself. */
export async function localDir(configDir: string): Promise<string> {
  const local = join(configDir, LOCAL_DIR)
  const ignore = join(local, '.gitignore')
  await refuseLinks(configDir, ignore)
  await mkdir(local, { recursive: true })
  await writeFile(ignore, '*\n')
  return local
}

/** Keeps a node under the id and version that were asked for, never under what the file says. */
async function keep(configDir: string, id: string, version: string, source: RegistryNodeSource) {
  await localDir(configDir)
  const file = bundlePath(configDir, id, version)
  await refuseLinks(configDir, file)
  await mkdir(dirname(file), { recursive: true })
  const kept = { definition: source.raw, templates: source.templates }
  await writeFile(file, JSON.stringify(kept, null, 2) + '\n')
}

async function fetched(
  registry: RemoteNodeReader,
  id: string,
  version: string,
): Promise<{ bundle: RegistryNodeSource } | { message: string }> {
  try {
    return { bundle: await registry.getNodeSource(id, version) }
  } catch (error) {
    if (error instanceof RegistryBundleError) return { message: error.message }
    throw error
  }
}

/**
 * Installs one node at the version asked for, or the registry's latest. A
 * version the lock already names must come with the same content; another
 * version replaces the entry.
 */
export async function addNode(
  registry: RemoteNodeReader,
  configDir: string,
  lock: NodeLock,
  spec: { id: string; version?: string },
): Promise<{ lock: NodeLock; outcome: NodeOutcome }> {
  const { id } = spec
  let listed
  try {
    listed = (await registry.getIndex()).nodes.find((node) => node.id === id)
  } catch (error) {
    if (!(error instanceof RegistryBundleError)) throw error
    return { lock, outcome: { kind: 'failed', ...spec, message: error.message } }
  }
  const version = spec.version ?? listed?.latest
  if (!listed || !version || !listed.versions.some((one) => one.version === version)) {
    return { lock, outcome: { kind: 'unknown', ...spec } }
  }
  const had = Object.hasOwn(lock.nodes, id) ? lock.nodes[id] : undefined
  if (had?.version === version && (await installedBundle(configDir, id, had))) {
    return { lock, outcome: { kind: 'same', id, version } }
  }
  const got = await fetched(registry, id, version)
  if ('message' in got) return { lock, outcome: { kind: 'failed', id, version, ...got } }
  if (had?.version === version && had.checksum !== got.bundle.checksum) {
    return { lock, outcome: { kind: 'differs', id, version } }
  }
  await keep(configDir, id, version, got.bundle)
  return {
    lock: {
      version: 1,
      nodes: { ...lock.nodes, [id]: { version, checksum: got.bundle.checksum } },
    },
    outcome: {
      kind: 'installed',
      id,
      version,
      ...(had && had.version !== version && { from: had.version }),
    },
  }
}

/** Brings back every node the lock names that isn't on this computer. The lock never changes. */
export async function installLocked(
  registry: RemoteNodeReader,
  configDir: string,
  lock: NodeLock,
  onNode?: (id: string, at: number, of: number) => void,
): Promise<NodeOutcome[]> {
  const ids = Object.keys(lock.nodes).sort()
  const outcomes: NodeOutcome[] = []
  for (const [index, id] of ids.entries()) {
    const entry = lock.nodes[id]!
    const { version } = entry
    onNode?.(id, index + 1, ids.length)
    if (await installedBundle(configDir, id, entry)) {
      outcomes.push({ kind: 'same', id, version })
      continue
    }
    const got = await fetched(registry, id, version)
    if ('message' in got) outcomes.push({ kind: 'failed', id, version, ...got })
    else if (got.bundle.checksum !== entry.checksum) outcomes.push({ kind: 'differs', id, version })
    else {
      await keep(configDir, id, version, got.bundle)
      outcomes.push({ kind: 'installed', id, version })
    }
  }
  return outcomes
}

/** Takes a node out of the lock and off this computer; false when it wasn't installed. */
export async function removeNode(
  configDir: string,
  lock: NodeLock,
  id: string,
): Promise<{ lock: NodeLock; removed: boolean }> {
  if (!NODE_ID.test(id) || !Object.hasOwn(lock.nodes, id)) return { lock, removed: false }
  const { [id]: _gone, ...rest } = lock.nodes
  const folder = join(configDir, LOCAL_DIR, 'nodes', id)
  await refuseLinks(configDir, folder)
  await rm(folder, { recursive: true, force: true })
  return { lock: { version: 1, nodes: rest }, removed: true }
}

/** A custom node kept on this computer: its definition as the instance gave it, and its code. */
export interface KeptCustomNode {
  version: string
  definition: NodeDefinition
  template: string | null
}

/** A Library item's id, as a custom node's type and its kept file name it. */
export const CUSTOM_ITEM_ID = /^[A-Za-z0-9_-]{1,100}$/

const customDir = (configDir: string) => join(configDir, LOCAL_DIR, 'custom')

/** Keeps a custom node the instance sent, in the folder that is never committed. */
export async function keepCustomNode(
  configDir: string,
  itemId: string,
  node: KeptCustomNode,
): Promise<void> {
  if (!CUSTOM_ITEM_ID.test(itemId)) return
  await localDir(configDir)
  const file = join(customDir(configDir), `${itemId}.json`)
  await refuseLinks(configDir, file)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(node, null, 2) + '\n')
}

/** The custom nodes kept on this computer, each under the type a graph names it by. */
export async function keptCustomNodes(configDir: string): Promise<KeptCustomNode[]> {
  const dir = customDir(configDir)
  await refuseLinks(configDir, dir)
  const names = await readdir(dir).catch(() => [] as string[])
  const kept: KeptCustomNode[] = []
  for (const name of names.sort()) {
    if (!name.endsWith('.json') || !CUSTOM_ITEM_ID.test(name.slice(0, -5))) continue
    const file = join(dir, name)
    await refuseLinks(configDir, file)
    try {
      const value = JSON.parse(await readFile(file, 'utf8')) as Partial<KeptCustomNode>
      // Named by its file, as the instance names it by its Library item: the id a definition
      // gives itself is never taken.
      const type = `${CUSTOM_NODE_TYPE_PREFIX}${name.slice(0, -5)}`
      const definition = nodeDefinitionSchema.safeParse({
        ...(value.definition as object),
        id: 'custom',
      })
      if (!definition.success) continue
      kept.push({
        version: typeof value.version === 'string' ? value.version : '',
        definition: { ...(definition.data as NodeDefinition), id: type },
        template: typeof value.template === 'string' ? value.template : null,
      })
    } catch {
      // A damaged file is a node not kept: the next pull writes it again.
    }
  }
  return kept
}

/**
 * Every node known without the instance: the built-in ones, the installed ones on this
 * computer, and the organization's own nodes a pull brought along.
 */
export async function localDefinitions(
  configDir: string,
  lock: NodeLock,
): Promise<NodeDefinition[]> {
  const installed: NodeDefinition[] = []
  for (const id of Object.keys(lock.nodes).sort()) {
    const bundle = await installedBundle(configDir, id, lock.nodes[id]!)
    if (bundle) installed.push(bundle.definition)
  }
  const custom = (await keptCustomNodes(configDir)).map((node) => node.definition)
  return [...bundledNodeDefinitions, ...installed, ...custom]
}

const schemaFile = (configDir: string) => join(configDir, LOCAL_DIR, 'schemas', 'workflow.json')

/**
 * Writes the schema editors check a `workflow.json` with: the built-in nodes
 * and every installed node that is on this computer. Written again whenever
 * the installed nodes change, and on a pull.
 */
export async function writeWorkflowSchema(configDir: string, lock: NodeLock): Promise<void> {
  const definitions = await localDefinitions(configDir, lock)
  await localDir(configDir)
  const file = schemaFile(configDir)
  await refuseLinks(configDir, file)
  await mkdir(dirname(file), { recursive: true })
  const schema = workflowFileSchema(definitions)
  await writeFile(file, JSON.stringify(schema, null, 2) + '\n')
  const nodeSchema = nodeFileSchema(definitions)
  await writeFile(join(dirname(file), NODE_SCHEMA_FILE), JSON.stringify(nodeSchema, null, 2) + '\n')
}

/** The schema as a workflow folder's graph file names it: a path from that folder, with `/`. */
export function schemaPathFrom(configDir: string, workflowDir: string): string {
  return relative(workflowDir, schemaFile(configDir)).split(sep).join('/')
}

const BUILT_IN = new Set(bundledNodeDefinitions.map((definition) => definition.id))

/**
 * The nodes some graph files use that are neither built in nor installed, each
 * at the version the workflow uses (the newest, where two differ). Whether the
 * registry has them is for the install to find out.
 */
export function nodesToInstall(
  graphs: readonly { nodes: readonly { type: string; version?: string }[] }[],
  lock: NodeLock,
): { id: string; version: string }[] {
  const wanted = new Map<string, string>()
  for (const node of graphs.flatMap((graph) => graph.nodes)) {
    const { type, version } = node
    if (BUILT_IN.has(type) || Object.hasOwn(lock.nodes, type)) continue
    if (!NODE_ID.test(type) || !version || !VERSION.test(version)) continue
    const had = wanted.get(type)
    if (!had || had.localeCompare(version, undefined, { numeric: true }) < 0) {
      wanted.set(type, version)
    }
  }
  return [...wanted].sort().map(([id, version]) => ({ id, version }))
}

/**
 * Installed nodes that some graph file uses at a newer version than the lock
 * names: the editor checks that file against the older node until it is moved.
 */
export function nodesBehind(
  graphs: readonly { nodes: readonly { type: string; version?: string }[] }[],
  lock: NodeLock,
): { id: string; uses: string; has: string }[] {
  const newest = new Map<string, string>()
  for (const { type, version } of graphs.flatMap((graph) => graph.nodes)) {
    if (!Object.hasOwn(lock.nodes, type) || !version || !VERSION.test(version)) continue
    const had = newest.get(type) ?? lock.nodes[type]!.version
    if (had.localeCompare(version, undefined, { numeric: true }) < 0) newest.set(type, version)
  }
  return [...newest].sort().map(([id, uses]) => ({ id, uses, has: lock.nodes[id]!.version }))
}

const canvasFile = (configDir: string) => join(configDir, LOCAL_DIR, 'canvas.json')

/** The local canvas's port and key from its last run, kept so an open page finds it again. */
export async function lastCanvas(configDir: string): Promise<{ port: number; key: string } | null> {
  const file = canvasFile(configDir)
  await refuseLinks(configDir, file)
  // Written here for this person only. A file others can read (one a repository brought along
  // is checked out that way) is not this program's, and its key isn't taken.
  const mode = await stat(file).then(
    (found) => found.mode,
    () => null,
  )
  if (mode === null || (process.platform !== 'win32' && (mode & 0o077) !== 0)) return null
  const text = await readFile(file, 'utf8').catch(() => null)
  if (text === null) return null
  try {
    const { port, key } = JSON.parse(text) as { port?: unknown; key?: unknown }
    const usable = typeof port === 'number' && Number.isInteger(port) && port > 1023 && port < 65536
    return usable && typeof key === 'string' ? { port, key } : null
  } catch {
    return null
  }
}

/** Kept in the folder that is never committed, readable by this person only. */
export async function keepCanvas(
  configDir: string,
  canvas: { port: number; key: string },
): Promise<void> {
  await localDir(configDir)
  const file = canvasFile(configDir)
  await refuseLinks(configDir, file)
  // Made anew: a file that was already there keeps the rights it had, whoever could read it.
  await rm(file, { force: true })
  await writeFile(file, JSON.stringify(canvas) + '\n', { mode: 0o600 })
}
