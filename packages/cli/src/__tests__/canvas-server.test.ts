import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bundledNodeDefinitions, toLocalFiles } from '@awaitstep/ir'
import {
  assetPath,
  canvasState,
  moveNode,
  startCanvasServer,
  type CanvasServer,
} from '../canvas-server.js'
import { writeWorkflowDir } from '../workflow-dir.js'
import { stepDoc } from './fake-instance.js'

/** One request to the server, with any `Host` a browser could be made to send. */
function call(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const sent = request(
      url,
      { method: options.method ?? 'GET', headers: options.headers },
      (response) => {
        let text = ''
        response.on('data', (chunk) => (text += chunk))
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text }))
      },
    )
    sent.on('error', reject)
    sent.end(options.body)
  })
}

describe('the local canvas', () => {
  let root: string
  let dir: string
  let assets: string
  let server: CanvasServer | undefined

  const everyFile = async () => {
    const texts: Record<string, string> = {}
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const path = join(entry.parentPath, entry.name)
      texts[path] = await readFile(path, 'utf8')
    }
    return texts
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'awaitstep-canvas-'))
    dir = join(root, 'flows', 'acme', 'flow')
    assets = join(root, 'page')
    await mkdir(assets)
    await writeFile(join(assets, 'index.html'), '<p>page</p>')
    await writeFile(join(root, 'secret.txt'), 'not the page’s')
    await writeWorkflowDir(
      dir,
      toLocalFiles({ ...stepDoc('Order paid'), nameStyle: 'lowercase' }),
      {
        workflowId: 'wf1',
        graphHash: 'h',
        project: {},
      },
    )
  })
  afterEach(async () => {
    await server?.close()
    server = undefined
    await rm(root, { recursive: true, force: true })
  })

  it('draws the workflow the files make, and says what is wrong when they make none', async () => {
    const drawn = await canvasState(dir, bundledNodeDefinitions)
    expect(drawn.name).toBe('Order paid')
    expect(drawn.document?.nodes.map((node) => node.id)).toEqual(['charge'])
    expect(drawn.findings).toEqual([])

    await writeFile(join(dir, 'workflow.json'), '{')
    const broken = await canvasState(dir, bundledNodeDefinitions)
    expect(broken.document).toBeNull()
    expect(broken.findings).toHaveLength(1)
  })

  it('writes a moved node to layout.json and changes no other file', async () => {
    const before = await everyFile()
    expect(await moveNode(dir, { id: 'charge', x: 120.4, y: -30.6 })).toBe(true)
    const after = await everyFile()
    const layout = join(dir, 'layout.json')
    expect(JSON.parse(after[layout]!).nodes.charge).toEqual({ x: 120, y: -31 })
    expect({ ...after, [layout]: '' }).toEqual({ ...before, [layout]: '' })
    expect((await canvasState(dir, bundledNodeDefinitions)).document?.nodes[0]?.position).toEqual({
      x: 120,
      y: -31,
    })
  })

  it.each([
    ['a node the graph doesn’t have', { id: 'nope', x: 1, y: 1 }],
    ['a name that isn’t a node’s', { id: '__proto__', x: 1, y: 1 }],
    ['a place that isn’t a number', { id: 'charge', x: '1', y: 1 }],
    ['a place out of range', { id: 'charge', x: 1e12, y: 1 }],
    ['no node at all', { id: undefined, x: 1, y: 1 }],
  ])('refuses to move %s, and writes nothing', async (_name, move) => {
    const before = await everyFile()
    expect(await moveNode(dir, move)).toBe(false)
    expect(await everyFile()).toEqual(before)
  })

  it('does not write through a linked layout file', async () => {
    const outside = join(root, 'outside.json')
    await writeFile(outside, 'mine')
    await rm(join(dir, 'layout.json'))
    await symlink(outside, join(dir, 'layout.json'))
    await expect(moveNode(dir, { id: 'charge', x: 1, y: 1 })).rejects.toThrow(/link/i)
    expect(await readFile(outside, 'utf8')).toBe('mine')
  })

  it.each(['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/%00'])(
    'serves nothing outside the page’s folder for %s',
    (path) => {
      const file = assetPath(assets, path)
      expect(file === null || file.startsWith(assets + '/')).toBe(true)
      expect(file ?? '').not.toContain('secret')
    },
  )

  describe('as served', () => {
    let base: string
    let key: string
    beforeEach(async () => {
      server = await startCanvasServer({
        root: join(root, 'flows'),
        definitions: bundledNodeDefinitions,
        assets,
      })
      const url = new URL(server.url)
      base = url.origin
      key = url.hash.slice(1)
    })

    it('listens on this computer only and gives the page without a key', async () => {
      expect(new URL(base).hostname).toBe('127.0.0.1')
      expect((await call(`${base}/`)).text).toBe('<p>page</p>')
      expect((await call(`${base}/..%2fsecret.txt`)).status).toBe(404)
    })

    it('gives the workflow and takes a move only with the key', async () => {
      const move = JSON.stringify({ path: 'acme/flow', id: 'charge', x: 5, y: 6 })
      expect((await call(`${base}/api/workflow`)).status).toBe(401)
      expect((await call(`${base}/api/layout`, { method: 'POST', body: move })).status).toBe(401)
      expect((await call(`${base}/api/events`)).status).toBe(401)
      const headers = { 'x-awaitstep-key': key }
      const listed = await call(`${base}/api/workflows`, { headers })
      expect(JSON.parse(listed.text)).toEqual({
        workflows: [{ path: 'acme/flow', name: 'Order paid' }],
      })
      const drawn = await call(`${base}/api/workflow?path=acme/flow`, { headers })
      expect(JSON.parse(drawn.text).name).toBe('Order paid')
      expect(
        (await call(`${base}/api/layout`, { method: 'POST', headers, body: move })).status,
      ).toBe(200)
      expect(JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8')).nodes.charge).toEqual({
        x: 5,
        y: 6,
      })
      // A folder is opened only by a path the list gave out.
      for (const path of ['../page', 'acme', '/etc', 'acme/flow/../flow']) {
        expect((await call(`${base}/api/workflow?path=${path}`, { headers })).status).toBe(404)
        const elsewhere = JSON.stringify({ path, id: 'charge', x: 1, y: 1 })
        expect(
          (await call(`${base}/api/layout`, { method: 'POST', headers, body: elsewhere })).status,
        ).toBe(400)
      }
    })

    it('answers nothing to a site that points its own name at this computer', async () => {
      const headers = { host: 'evil.example:80', 'x-awaitstep-key': key }
      expect((await call(`${base}/api/workflow`, { headers })).status).toBe(403)
      expect((await call(`${base}/`, { headers: { host: 'evil.example' } })).status).toBe(403)
    })
  })
})
