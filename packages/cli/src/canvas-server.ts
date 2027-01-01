import { randomBytes, timingSafeEqual } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join, normalize, relative, sep } from 'node:path'
import {
  LOCAL_GRAPH_FILE,
  LOCAL_LAYOUT_FILE,
  LOCAL_STATE_FILE,
  type ArtifactIR,
  type LocalCanvasState,
  type LocalCanvasWorkflow,
  type LocalLayout,
  type NodeDefinition,
} from '@awaitstep/ir'
import { checkWorkflowFiles } from './check.js'
import { localWorkflows } from './commands.js'
import { documentOf } from './sync.js'
import { readWorkflowDir, refuseLinks } from './workflow-dir.js'

/**
 * The local canvas: a page on this computer that draws one workflow folder
 * and lets its nodes be moved. It reads the folder and the installed nodes,
 * writes `layout.json` and, for a node edited on the page, the file that holds the node, and
 * contacts nothing.
 */

export type CanvasState = LocalCanvasState

export async function canvasState(
  dir: string,
  definitions: readonly NodeDefinition[],
): Promise<CanvasState> {
  const known = new Map(definitions.map((definition) => [definition.id, definition]))
  try {
    const { files, texts, unlisted } = await readWorkflowDir(dir)
    const findings = checkWorkflowFiles(files, texts, known, unlisted)
    let document: ArtifactIR | null = null
    try {
      const built = documentOf(files, texts)
      if (built.ok) document = built.value
    } catch {
      // A graph file that isn't a graph: the findings already say so.
    }
    const used = new Set(document?.nodes.map((node) => node.type))
    return {
      name: typeof files.graph.name === 'string' ? files.graph.name : '',
      document,
      nodes: {
        nodes: definitions.filter((definition) => used.has(definition.id)).map(withoutRemoteIcon),
        custom: [],
      },
      findings,
      nodeFiles: Object.fromEntries(
        files.graph.nodes.map((node) => [
          node.id,
          files.nodePaths && Object.hasOwn(files.nodePaths, node.id)
            ? files.nodePaths[node.id]!
            : LOCAL_GRAPH_FILE,
        ]),
      ),
    }
  } catch (error) {
    // A file is named as it is in the folder, not by where the folder is on this computer.
    const message = (error instanceof Error ? error.message : String(error))
      .split(dir + sep)
      .join('')
    return { name: '', document: null, nodes: { nodes: [], custom: [] }, findings: [{ message }] }
  }
}

/**
 * The page contacts nothing but this program, so an icon kept at another
 * address is left out and the node draws with the stand-in icon.
 */
function withoutRemoteIcon(definition: NodeDefinition): NodeDefinition {
  if (!definition.icon || definition.icon.startsWith('data:')) return definition
  const { icon: _remote, ...rest } = definition
  return rest
}

const MAX_COORDINATE = 1_000_000

/**
 * Records where a node was dragged to. `layout.json` is the only file this
 * writes, and only for a node the graph file has. False when it was refused.
 */
export async function moveNode(
  dir: string,
  move: { id: unknown; x: unknown; y: unknown },
): Promise<boolean> {
  const { id, x, y } = move
  const inRange = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
  if (typeof id !== 'string' || !inRange(x) || !inRange(y)) return false
  const { files } = await readWorkflowDir(dir)
  if (!files.graph.nodes.some((node) => node.id === id)) return false
  const file = join(dir, LOCAL_LAYOUT_FILE)
  await refuseLinks(dir, file)
  const layout: LocalLayout = {
    nodes: { ...files.layout?.nodes },
    edges: { ...files.layout?.edges },
  }
  // Set as an own key whatever the id is called.
  Object.defineProperty(layout.nodes, id, {
    value: { x: Math.round(x), y: Math.round(y) },
    enumerable: true,
    writable: true,
    configurable: true,
  })
  await writeFile(file, JSON.stringify(layout, null, 2) + '\n')
  return true
}

/** What the page sends to change a node: its new name and inputs, and the ones it started from. */
export interface NodeEdit {
  id: unknown
  name: unknown
  inputs: unknown
  /** The name and inputs the page drew, so a file changed since is never written over. */
  was: unknown
}

export type NodeEditOutcome = 'written' | 'refused' | 'changed'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Writes a node's name and inputs to the file that holds the node: its own
 * file under `nodes/`, or the graph file for a node kept there. Nothing else
 * of the node changes (its id, type, version, and a step's code stay the
 * file's), and no other file is written. `changed` when the file no longer
 * holds what the page started from.
 */
export async function editNode(dir: string, edit: NodeEdit): Promise<NodeEditOutcome> {
  const { id, name, inputs, was } = edit
  if (typeof id !== 'string' || typeof name !== 'string' || name.trim() === '') return 'refused'
  if (!isRecord(inputs) || !isRecord(was) || !isRecord(was.inputs)) return 'refused'
  const { files } = await readWorkflowDir(dir)
  const node = files.graph.nodes.find((one) => one.id === id)
  if (!node) return 'refused'
  // A step's code is its file: an input by that name would take its place when the files are read.
  if (node.code !== undefined && Object.hasOwn(inputs, 'code')) return 'refused'
  if (was.name !== node.name || !same(was.inputs, node.inputs ?? {})) return 'changed'

  const own = files.nodePaths && Object.hasOwn(files.nodePaths, id) ? files.nodePaths[id]! : null
  const file = join(dir, own ?? LOCAL_GRAPH_FILE)
  await refuseLinks(dir, file)
  const held: unknown = JSON.parse(await readFile(file, 'utf8'))
  const target = own
    ? held
    : isRecord(held) && Array.isArray(held.nodes)
      ? held.nodes.find((one) => isRecord(one) && one.id === id)
      : null
  if (!isRecord(target)) return 'refused'
  target.name = name
  target.inputs = inputs
  await writeFile(file, JSON.stringify(held, null, 2) + '\n')
  return 'written'
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
}

/** A file of the page by its request path, or null for a path that leaves the page's folder. */
export function assetPath(assets: string, requestPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(requestPath)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  const file = normalize(join(assets, decoded === '/' ? 'index.html' : decoded))
  return file === assets || file.startsWith(assets + sep) ? file : null
}

/** A request body as a move; anything else is a move of nothing, which is refused. */
function readMove(text: string | null): { path: unknown; id: unknown; x: unknown; y: unknown } {
  const nothing = { path: undefined, id: undefined, x: undefined, y: undefined }
  if (text === null) return nothing
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return nothing
    const { path, id, x, y } = value as Record<string, unknown>
    return { path, id, x, y }
  } catch {
    return nothing
  }
}

/** A request body as a node edit; anything else edits nothing, which is refused. */
function readEdit(text: string | null): NodeEdit & { path: unknown } {
  const nothing = {
    path: undefined,
    id: undefined,
    name: undefined,
    inputs: undefined,
    was: undefined,
  }
  if (text === null) return nothing
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value)) return nothing
    const { path, id, name, inputs, was } = value
    return { path, id, name, inputs, was }
  } catch {
    return nothing
  }
}

export type CanvasWorkflow = LocalCanvasWorkflow

/** The workflow folders under `root` (or the one given), each with the name its graph file gives. */
export async function canvasWorkflows(
  root: string,
  only?: string,
): Promise<(CanvasWorkflow & { dir: string })[]> {
  const dirs = (await localWorkflows(only ?? root)).map((local) => local.dir)
  const found: (CanvasWorkflow & { dir: string })[] = []
  for (const dir of dirs) {
    const graph = await readFile(join(dir, LOCAL_GRAPH_FILE), 'utf8')
      .then((text) => JSON.parse(text) as { name?: unknown; kind?: unknown } | null)
      .catch(() => null)
    const path = relative(root, dir).split(sep).join('/')
    found.push({
      dir,
      path,
      name: typeof graph?.name === 'string' ? graph.name : '',
      ...(graph?.kind === 'script' && { kind: 'script' as const }),
    })
  }
  return found
}

export interface CanvasServerOptions {
  /** The folder the workflows are kept in. */
  root: string
  /** A folder inside it, to open only the workflows there. */
  only?: string
  definitions: readonly NodeDefinition[]
  /** The built page: a folder with `index.html`. */
  assets: string
  /**
   * The port and key of the run before, so a page left open finds the program
   * again. A port that is taken is replaced by a free one.
   */
  before?: {
    port: number
    key: string
  }
  /** The name of the folder the project is kept in, shown above the list of workflows. */
  folder?: string
}

export interface CanvasServer {
  /** The address to open, with the key the page needs. */
  url: string
  port: number
  key: string
  close(): Promise<void>
}

/** The page may load and contact this program only: nothing it draws reaches another address. */
const CONTENT_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  // The canvas places its nodes with style attributes.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  // The page's own fonts are inside its style file.
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

const MAX_WATCHED = 2000
const MAX_DEPTH = 8
/** How often the folders are looked at again, for what no watch tells of. */
const LOOK_AGAIN_MS = 2000

/**
 * Tells of every file that changes under `top`, by name. Each folder is
 * watched on its own: a watch on a folder goes by the names in it, so a file
 * an editor replaces (written beside, then renamed over) is still followed,
 * which a watch on the file itself is not. Folders made later are picked up.
 * A watch belongs to the folder it was put on, not to its name: a folder that
 * is removed and made again (a branch switched away and back) is a new one,
 * known by its number on the disk and when it was made, and gets a new watch. Nothing tells of the
 * top folder coming back, so the folders are also looked at again now and then.
 */
function watchFolders(top: string, changed: (file: string) => void): { close(): void } {
  const watchers = new Map<string, { watcher: FSWatcher; folder: string }>()
  let closed = false
  let again: NodeJS.Timeout | undefined

  const folders = async (dir: string, depth: number, found: Map<string, string>) => {
    if (found.size >= MAX_WATCHED || depth > MAX_DEPTH) return
    const folder = await stat(dir).then(
      // The number alone can be given out again to the folder made in its place.
      (is) => `${is.dev}:${is.ino}:${is.birthtimeMs}`,
      () => null,
    )
    if (folder === null) return
    found.set(dir, folder)
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules')
        continue
      await folders(join(dir, entry.name), depth + 1, found)
    }
  }
  const scan = async (first: boolean) => {
    const found = new Map<string, string>()
    await folders(top, 0, found)
    if (closed) return
    for (const [dir, { watcher, folder }] of watchers) {
      if (found.get(dir) === folder) continue
      watcher.close()
      watchers.delete(dir)
    }
    for (const [dir, folder] of found) {
      if (watchers.has(dir)) continue
      try {
        const watcher = watch(dir, (_event, name) => {
          if (!name) return
          const file = join(dir, name)
          // A folder's own entry changing says nothing a file's doesn't.
          if (!watchers.has(file)) changed(file)
          clearTimeout(again)
          again = setTimeout(() => void scan(false), 150)
        })
        watcher.on('error', () => {
          watcher.close()
          if (watchers.get(dir)?.watcher === watcher) watchers.delete(dir)
        })
        watchers.set(dir, { watcher, folder })
        // Files written into a new folder before it was watched.
        if (!first) changed(dir)
      } catch {
        // A folder that went away between the listing and the watch.
      }
    }
  }
  void scan(true)
  const lookAgain = setInterval(() => void scan(false), LOOK_AGAIN_MS)
  lookAgain.unref()
  return {
    close() {
      closed = true
      clearTimeout(again)
      clearInterval(lookAgain)
      for (const { watcher } of watchers.values()) watcher.close()
      watchers.clear()
    },
  }
}

const KEY = /^[A-Za-z0-9_-]{32}$/
const MAX_BODY = 10_000

/** A node's inputs can be long text; a move never is. */
const MAX_NODE_BODY = 1_000_000

function body(request: IncomingMessage, most = MAX_BODY): Promise<string | null> {
  return new Promise((resolve) => {
    let text = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      text += chunk
      if (text.length > most) {
        resolve(null)
        request.destroy()
      }
    })
    request.on('end', () => resolve(text))
    request.on('error', () => resolve(null))
  })
}

/**
 * Serves the page on this computer only. Three things keep another site or
 * another computer out: it listens on the loopback address, it answers only
 * to its own address as `Host` (a site that points its name at 127.0.0.1 is
 * refused), and the data and the writes need the key in the opened address.
 */
export async function startCanvasServer(options: CanvasServerOptions): Promise<CanvasServer> {
  const { root, only, definitions, assets, folder = '' } = options
  const key = KEY.test(options.before?.key ?? '')
    ? options.before!.key
    : randomBytes(24).toString('base64url')
  const streams = new Set<ServerResponse>()
  let hosts: string[] = []
  // One write at a time: each reads a file, changes one node in it and writes it back.
  let moving: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(move: () => Promise<T>): Promise<T> => {
    const mine = moving.then(move, move)
    moving = mine.catch(() => {})
    return mine
  }

  const keyed = (request: IncomingMessage) => {
    const given = Buffer.from(String(request.headers['x-awaitstep-key'] ?? ''))
    const wanted = Buffer.from(key)
    return given.length === wanted.length && timingSafeEqual(given, wanted)
  }
  const json = (response: ServerResponse, status: number, value: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    response.end(JSON.stringify(value))
  }

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    if (!hosts.includes(request.headers.host ?? '')) return json(response, 403, { error: 'host' })
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname.startsWith('/api/')) {
      // The key travels in a header a page of another site can't set without being asked first.
      const streamKey = url.pathname === '/api/events' ? url.searchParams.get('key') : null
      if (!keyed(request) && streamKey !== key) return json(response, 401, { error: 'key' })
      if (url.pathname === '/api/workflows' && request.method === 'GET') {
        const workflows = (await canvasWorkflows(root, only)).map(
          ({ dir: _dir, ...workflow }) => workflow,
        )
        return json(response, 200, { folder, workflows })
      }
      // A workflow is named by a path the list gave out, never by a path taken as typed.
      const dirOf = async (path: unknown) =>
        (await canvasWorkflows(root, only)).find((workflow) => workflow.path === path)?.dir
      if (url.pathname === '/api/workflow' && request.method === 'GET') {
        const dir = await dirOf(url.searchParams.get('path'))
        if (!dir) return json(response, 404, { error: 'not found' })
        await refuseLinks(root, dir)
        return json(response, 200, await canvasState(dir, definitions))
      }
      if (url.pathname === '/api/events' && request.method === 'GET') {
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
        })
        response.write(': open\n\n')
        streams.add(response)
        request.on('close', () => streams.delete(response))
        return
      }
      if (url.pathname === '/api/layout' && request.method === 'POST') {
        const text = await body(request)
        const move = readMove(text)
        const dir = await dirOf(move.path)
        const moved = dir
          ? await inTurn(() => refuseLinks(root, dir).then(() => moveNode(dir, move))).catch(
              () => false,
            )
          : false
        return json(response, moved ? 200 : 400, { moved })
      }
      if (url.pathname === '/api/node' && request.method === 'POST') {
        const edit = readEdit(await body(request, MAX_NODE_BODY))
        const dir = await dirOf(edit.path)
        const outcome = dir
          ? await inTurn(() => refuseLinks(root, dir).then(() => editNode(dir, edit))).catch(
              () => 'refused' as const,
            )
          : 'refused'
        return json(response, outcome === 'written' ? 200 : outcome === 'changed' ? 409 : 400, {
          outcome,
        })
      }
      return json(response, 404, { error: 'not found' })
    }
    if (request.method !== 'GET') return json(response, 405, { error: 'method' })
    const file = assetPath(assets, url.pathname)
    const content = file ? await readFile(file).catch(() => null) : null
    if (!file || content === null) return json(response, 404, { error: 'not found' })
    response.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': CONTENT_POLICY,
    })
    response.end(content)
  }

  const server: Server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) json(response, 500, { error: 'failed' })
      else response.end()
    })
  })
  const listen = (port: number) =>
    new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false))
      server.listen(port, '127.0.0.1', () => resolve(true))
    })
  const wanted = options.before?.port ?? 0
  if (!(await listen(wanted)) && (wanted === 0 || !(await listen(0)))) {
    throw new Error('Couldn’t open a port on this computer for the canvas')
  }
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  hosts = [`127.0.0.1:${port}`, `localhost:${port}`]

  // One message for a burst of writes, naming the files (from `root`, with `/`) so the page can
  // say what it redrew from. The folder's own bookkeeping is no change to draw.
  let timer: NodeJS.Timeout | undefined
  const changed = new Set<string>()
  const watched = only ?? root
  const watcher = watchFolders(watched, (file) => {
    if (file.split(sep).at(-1) === LOCAL_STATE_FILE) return
    changed.add(relative(root, file).split(sep).join('/'))
    clearTimeout(timer)
    timer = setTimeout(() => {
      const message = `data: ${JSON.stringify({ files: [...changed] })}\n\n`
      changed.clear()
      for (const stream of streams) stream.write(message)
    }, 80)
  })

  return {
    url: `http://127.0.0.1:${port}/#${key}`,
    port,
    key,
    close: () =>
      new Promise((resolve) => {
        clearTimeout(timer)
        watcher.close()
        for (const stream of streams) stream.end()
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
