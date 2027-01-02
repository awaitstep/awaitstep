import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { get, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bundledNodeDefinitions, toLocalFiles } from '@awaitstep/ir'
import {
  assetPath,
  canvasState,
  editNode,
  moveNode,
  startCanvasServer,
  type CanvasServer,
} from '../canvas-server.js'
import { keepCanvas, lastCanvas } from '../nodes.js'
import { readWorkflowDir, writeWorkflowDir } from '../workflow-dir.js'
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

/** The workflow file with more nodes at the end of its flow, which may be written on one line. */
const withMore = (text: string, more: string) =>
  text.includes('\n  ],\n')
    ? text.replace(/\n {2}\],\n(?![\s\S]*\n {2}\],\n)/, `\n${more}  ],\n`)
    : text.replace(
        / {2}flow: \[(.*)\],\n\}\)/s,
        (_all, one: string) => `  flow: [\n    ${one},\n${more}  ],\n})`,
      )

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

    await writeFile(join(dir, 'workflow.ts'), 'export default {')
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

  describe('a node edited on the page', () => {
    const file = () => join(dir, 'workflow.ts')
    const drawn = async () => {
      const node = (await readWorkflowDir(dir)).files.graph.nodes.find(
        (one) => one.id === 'charge',
      )!
      return { name: node.name, inputs: node.inputs ?? {} }
    }

    it('writes the name and inputs into the workflow file and changes nothing else', async () => {
      // What a person typed around the node stays as typed.
      await writeFile(file(), `// my note\n${await readFile(file(), 'utf8')}`)
      const before = await everyFile()
      const first = (await readWorkflowDir(dir)).files.graph.nodes[0]!
      const was = await drawn()
      const outcome = await editNode(dir, {
        id: 'charge',
        name: 'Charge the card',
        inputs: { ...was.inputs, note: 'new' },
        was,
      })
      expect(outcome).toBe('written')
      const after = await everyFile()
      const node = (await readWorkflowDir(dir)).files.graph.nodes[0]!
      expect(node.name).toBe('Charge the card')
      expect(node.inputs?.note).toBe('new')
      // What the page never sends stays the file's: the id, the type, the step's code file.
      expect({ ...node, name: '', inputs: {} }).toEqual({ ...first, name: '', inputs: {} })
      expect(after[file()]!.startsWith('// my note\n')).toBe(true)
      expect({ ...after, [file()]: '' }).toEqual({ ...before, [file()]: '' })
      const state = await canvasState(dir, bundledNodeDefinitions)
      expect(state.document?.nodes[0]?.name).toBe('Charge the card')
    })

    it('refuses an edit made from what the file no longer holds, and writes nothing', async () => {
      const was = await drawn()
      const text = await readFile(file(), 'utf8')
      await writeFile(file(), text.replace(`name: '${was.name}'`, "name: 'Renamed in the editor'"))
      const before = await everyFile()
      expect(before[file()]).toContain('Renamed in the editor')
      expect(await editNode(dir, { id: 'charge', name: 'Mine', inputs: was.inputs, was })).toBe(
        'changed',
      )
      expect(await everyFile()).toEqual(before)
    })

    it.each([
      ['a node the graph doesn’t have', { id: 'nope' }],
      ['a name that isn’t a node’s', { id: '__proto__' }],
      ['an empty name', { name: ' ' }],
      ['inputs that aren’t an object', { inputs: [] }],
      ['an input that would take the place of a step’s code file', { inputs: { code: 'x' } }],
    ])('refuses %s, and writes nothing', async (_name, change) => {
      const was = await drawn()
      const before = await everyFile()
      const edit = { id: 'charge', name: 'Charge', inputs: was.inputs, was, ...change }
      expect(await editNode(dir, edit)).toBe('refused')
      expect(await everyFile()).toEqual(before)
    })

    it('does not write through a linked workflow file', async () => {
      const was = await drawn()
      const outside = join(root, 'outside.ts')
      await writeFile(outside, await readFile(file(), 'utf8'))
      const mine = await readFile(outside, 'utf8')
      await rm(file())
      await symlink(outside, file())
      await expect(
        editNode(dir, { id: 'charge', name: 'Other', inputs: was.inputs, was }),
      ).rejects.toThrow(/link/i)
      expect(await readFile(outside, 'utf8')).toBe(mine)
    })
  })

  it.each(['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/%00'])(
    'serves nothing outside the page’s folder for %s',
    (path) => {
      const file = assetPath(assets, path)
      expect(file === null || file.startsWith(assets + '/')).toBe(true)
      expect(file ?? '').not.toContain('secret')
    },
  )

  it('sends no icon kept at another address, so the page contacts nothing else', async () => {
    const [first] = bundledNodeDefinitions
    const type = (await canvasState(dir, bundledNodeDefinitions)).document!.nodes[0]!.type
    const state = await canvasState(dir, [
      { ...first!, id: type, icon: 'https://elsewhere.example/icon.svg' },
    ])
    expect(state.nodes.nodes).toHaveLength(1)
    expect(state.nodes.nodes[0]!.icon).toBeUndefined()
  })

  it('takes the key of its last run only from a file no one else can read', async () => {
    const config = join(root, 'repo')
    await mkdir(config)
    const kept = { port: 5123, key: 'k'.repeat(32) }
    await keepCanvas(config, kept)
    expect(await lastCanvas(config)).toEqual(kept)
    // As a repository's checkout would leave a file it brought along.
    await chmod(join(config, '.awaitstep', 'canvas.json'), 0o644)
    expect(await lastCanvas(config)).toBeNull()
    // Kept again, it is this person's alone once more.
    await keepCanvas(config, kept)
    expect(await lastCanvas(config)).toEqual(kept)
  })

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
        folder: '',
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

    it('keeps following a file an editor replaces by writing beside it and renaming', async () => {
      const file = join(dir, 'workflow.ts')
      const text = await readFile(file, 'utf8')
      const told: string[] = []
      const stream = get(`${base}/api/events?key=${key}`, (response) => {
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => told.push(chunk))
      })
      const replace = async () => {
        await writeFile(`${file}.tmp`, text)
        await rename(`${file}.tmp`, file)
      }
      const toldOf = async (count: number) => {
        for (let waited = 0; waited < 40; waited++) {
          if (told.filter((chunk) => chunk.includes('acme/flow/workflow.ts')).length >= count)
            return true
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return false
      }
      try {
        await new Promise((resolve) => setTimeout(resolve, 100))
        await replace()
        expect(await toldOf(1)).toBe(true)
        await replace()
        expect(await toldOf(2)).toBe(true)
      } finally {
        stream.destroy()
      }
    })

    it('keeps following a folder that is removed and made again, the top one too', async () => {
      const top = join(root, 'flows')
      const away = join(root, 'away')
      const file = join(dir, 'workflow.ts')
      const text = await readFile(file, 'utf8')
      const told: string[] = []
      const stream = get(`${base}/api/events?key=${key}`, (response) => {
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => told.push(chunk))
      })
      const toldAfter = async (edit: () => Promise<void>) => {
        // Past the next look at the folders, as an edit made a while after a branch switch is.
        await new Promise((resolve) => setTimeout(resolve, 2300))
        told.length = 0
        await edit()
        for (let waited = 0; waited < 40; waited++) {
          if (told.some((chunk) => chunk.includes('acme/flow/workflow.ts'))) return true
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return false
      }
      try {
        // The workflow's folder: copied away, removed, copied back.
        await cp(dir, away, { recursive: true })
        await rm(dir, { recursive: true })
        await cp(away, dir, { recursive: true })
        expect(await toldAfter(() => writeFile(file, text + ' '))).toBe(true)
        // The folder the workflows are kept in.
        await rm(away, { recursive: true })
        await cp(top, away, { recursive: true })
        await rm(top, { recursive: true })
        await cp(away, top, { recursive: true })
        expect(await toldAfter(() => writeFile(file, text))).toBe(true)
      } finally {
        stream.destroy()
      }
    }, 15_000)

    it('takes moves sent at the same moment one after the other, losing none', async () => {
      const headers = { 'x-awaitstep-key': key }
      const file = join(dir, 'workflow.ts')
      const ids = ['a', 'b', 'c', 'd'].map((letter) => `charge_${letter}`)
      const text = await readFile(file, 'utf8')
      const more = ids.map(
        (id) => `    step('${id}', { name: '${id}', code: './steps/charge.ts' }),\n`,
      )
      await writeFile(file, withMore(text, more.join('')))
      await Promise.all(
        ids.map((id, index) =>
          call(`${base}/api/layout`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ path: 'acme/flow', id, x: index + 1, y: 7 }),
          }),
        ),
      )
      const layout = JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'))
      expect(ids.map((id) => layout.nodes[id])).toEqual(
        ids.map((_id, index) => ({ x: index + 1, y: 7 })),
      )
    })

    it('answers nothing to a site that points its own name at this computer', async () => {
      const headers = { host: 'evil.example:80', 'x-awaitstep-key': key }
      expect((await call(`${base}/api/workflow`, { headers })).status).toBe(403)
      expect((await call(`${base}/`, { headers: { host: 'evil.example' } })).status).toBe(403)
    })
  })
})
