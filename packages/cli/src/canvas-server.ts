import { randomBytes, timingSafeEqual } from 'node:crypto'
import { watch } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import {
  LOCAL_LAYOUT_FILE,
  LOCAL_STATE_FILE,
  type ArtifactIR,
  type LocalLayout,
  type NodeDefinition,
} from '@awaitstep/ir'
import { checkWorkflowFiles, type CheckFinding } from './check.js'
import { documentOf } from './sync.js'
import { readWorkflowDir, refuseLinks } from './workflow-dir.js'

/**
 * The local canvas: a page on this computer that draws one workflow folder
 * and lets its nodes be moved. It reads the folder and the installed nodes,
 * writes `layout.json` and nothing else, and contacts nothing.
 */

/** What the page draws: the workflow as the files make it, or why they make none. */
export interface CanvasState {
  name: string
  /** Null when the files don't build a workflow; `findings` says why. */
  document: ArtifactIR | null
  /** The nodes the page can draw with their own names and icons. */
  nodes: { nodes: NodeDefinition[]; custom: [] }
  findings: CheckFinding[]
}

export async function canvasState(
  dir: string,
  definitions: readonly NodeDefinition[],
): Promise<CanvasState> {
  const known = new Map(definitions.map((definition) => [definition.id, definition]))
  try {
    const { files, texts } = await readWorkflowDir(dir)
    const findings = checkWorkflowFiles(files, texts, known)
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
      nodes: { nodes: definitions.filter((definition) => used.has(definition.id)), custom: [] },
      findings,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { name: '', document: null, nodes: { nodes: [], custom: [] }, findings: [{ message }] }
  }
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
function readMove(text: string | null): { id: unknown; x: unknown; y: unknown } {
  const nothing = { id: undefined, x: undefined, y: undefined }
  if (text === null) return nothing
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return nothing
    const { id, x, y } = value as Record<string, unknown>
    return { id, x, y }
  } catch {
    return nothing
  }
}

export interface CanvasServerOptions {
  dir: string
  definitions: readonly NodeDefinition[]
  /** The built page: a folder with `index.html`. */
  assets: string
  /** 0 picks a free port. */
  port?: number
}

export interface CanvasServer {
  /** The address to open, with the key the page needs. */
  url: string
  close(): Promise<void>
}

const MAX_BODY = 10_000

function body(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let text = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      text += chunk
      if (text.length > MAX_BODY) {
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
 * refused), and the data and the one write need the key in the opened address.
 */
export async function startCanvasServer(options: CanvasServerOptions): Promise<CanvasServer> {
  const { dir, definitions, assets } = options
  const key = randomBytes(24).toString('base64url')
  const streams = new Set<ServerResponse>()
  let hosts: string[] = []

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
      if (url.pathname === '/api/workflow' && request.method === 'GET') {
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
        const moved = await moveNode(dir, readMove(text)).catch(() => false)
        return json(response, moved ? 200 : 400, { moved })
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
    })
    response.end(content)
  }

  const server: Server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) json(response, 500, { error: 'failed' })
      else response.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  hosts = [`127.0.0.1:${port}`, `localhost:${port}`]

  // One "changed" for a burst of writes. The folder's own bookkeeping is no change to draw.
  let timer: NodeJS.Timeout | undefined
  const watcher = watch(dir, { recursive: true }, (_event, file) => {
    if (file === LOCAL_STATE_FILE) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      for (const stream of streams) stream.write('data: changed\n\n')
    }, 80)
  })
  watcher.on('error', () => {})

  return {
    url: `http://127.0.0.1:${port}/#${key}`,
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
