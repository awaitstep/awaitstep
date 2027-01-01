import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fromLocalFiles, toLocalFiles, type ArtifactIR } from '@awaitstep/ir'
import { readWorkflowDir, workflowDirChanges, writeWorkflowDir } from '../workflow-dir.js'

const ir: ArtifactIR = {
  kind: 'workflow',
  irVersion: 4,
  metadata: { name: 'Order paid', version: 1, createdAt: 'a', updatedAt: 'b' },
  nodes: [
    {
      id: 'charge',
      type: 'step',
      name: 'Charge',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      data: { code: 'export default async function charge() {}\n' },
    },
    { id: 'wait', type: 'sleep', name: 'Wait', version: '1.0.0', data: { duration: '1 minute' } },
  ],
  edges: [{ id: 'e1', source: 'charge', target: 'wait' }],
  entryNodeId: 'charge',
  runtime: { files: [{ path: 'handlers/fetch.ts', source: 'export default 1\n' }] },
}
const pulled = { workflowId: 'wf1', graphHash: 'hash1', project: {} }

let dir: string
beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'awaitstep-cli-')), 'wf')
})
afterEach(() => rm(join(dir, '..'), { recursive: true, force: true }))

describe('workflow folder', () => {
  it('gives back the pulled document, and what it was pulled at', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    const read = await readWorkflowDir(dir)
    expect(fromLocalFiles(read.files)).toEqual({ ok: true, value: ir })
    expect(read.base).toMatchObject(pulled)
  })

  it('keeps the schema an editor checks the graph file with out of the workflow', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled, '../.awaitstep/schemas/workflow.json')
    const text = await readFile(join(dir, 'workflow.json'), 'utf8')
    expect(JSON.parse(text)).toMatchObject({ $schema: '../.awaitstep/schemas/workflow.json' })
    // It is no edit, and what a push would send is the pulled document, without it.
    expect(await workflowDirChanges(dir)).toMatchObject({ changed: [], added: [], removed: [] })
    expect(fromLocalFiles((await readWorkflowDir(dir)).files)).toEqual({ ok: true, value: ir })
  })

  it('reports nothing changed right after a pull, then each kind of edit', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    expect(await workflowDirChanges(dir)).toEqual({
      changed: [],
      added: [],
      removed: [],
      ignored: [],
    })
    await writeFile(
      join(dir, 'steps/charge.ts'),
      'export default async function charge() { return 1 }\n',
    )
    await writeFile(join(dir, 'handlers/queue.ts'), 'export default 2\n')
    await rm(join(dir, 'handlers/fetch.ts'))
    expect(await workflowDirChanges(dir)).toEqual({
      changed: ['steps/charge.ts'],
      added: ['handlers/queue.ts'],
      removed: ['handlers/fetch.ts'],
      ignored: [],
    })
  })

  it('makes the folder the pulled copy: a file it no longer has goes, one the CLI can’t keep stays', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    await writeFile(join(dir, '.DS_Store'), 'finder')
    const next: ArtifactIR = {
      ...ir,
      nodes: [ir.nodes[1]!],
      edges: [],
      entryNodeId: 'wait',
      runtime: {},
    }
    await writeWorkflowDir(dir, toLocalFiles(next), { ...pulled, graphHash: 'hash2' })
    await expect(readFile(join(dir, 'steps/charge.ts'), 'utf8')).rejects.toThrow()
    await expect(readFile(join(dir, 'handlers/fetch.ts'), 'utf8')).rejects.toThrow()
    expect(await readFile(join(dir, '.DS_Store'), 'utf8')).toBe('finder')
  })

  it.each(['../outside.ts', '/etc/passwd', 'steps/../../outside.ts', 'steps\\..\\x.ts'])(
    'refuses to write %s, a path that leaves the folder',
    async (path) => {
      const files = toLocalFiles(ir)
      files.sources[path] = 'x'
      await expect(writeWorkflowDir(dir, files, pulled)).rejects.toThrow(/won’t write/)
    },
  )

  it('never reads a file the graph names outside the folder', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    await writeFile(join(dir, '..', 'secret.ts'), 'SECRET')
    const node = JSON.parse(await readFile(join(dir, 'nodes/charge.json'), 'utf8'))
    node.code = '../secret.ts'
    await writeFile(join(dir, 'nodes/charge.json'), JSON.stringify(node))
    const read = await readWorkflowDir(dir)
    expect(JSON.stringify(read.texts)).not.toContain('SECRET')
    expect(fromLocalFiles(read.files)).toMatchObject({
      ok: false,
      errors: [{ file: '../secret.ts', nodeId: 'charge' }],
    })
  })

  it('keeps each node in a file of its own, which the graph file lists in order', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    const graph = JSON.parse(await readFile(join(dir, 'workflow.json'), 'utf8'))
    expect(graph.nodes).toEqual(ir.nodes.map((node) => `nodes/${node.id}.json`))
    const node = JSON.parse(await readFile(join(dir, 'nodes/charge.json'), 'utf8'))
    expect(node).toMatchObject({ id: 'charge', type: 'step', code: 'steps/charge.ts' })
    // Edited there, the change is the workflow's; the file is never a project file.
    node.name = 'Charge the card'
    await writeFile(join(dir, 'nodes/charge.json'), JSON.stringify(node))
    const read = await readWorkflowDir(dir)
    expect(read.files.graph.nodes.find((one) => one.id === 'charge')?.name).toBe('Charge the card')
    expect(Object.keys(read.files.sources).filter((path) => path.startsWith('nodes/'))).toEqual([])
    expect((await workflowDirChanges(dir)).changed).toEqual(['nodes/charge.json'])
  })

  it.each([
    ['a node file the graph file lists is missing', 'nodes/charge.json', null, /is missing/],
    [
      'a listed path is outside the nodes folder',
      null,
      '../other/charge.json',
      /isn’t a file in nodes/,
    ],
  ])('refuses to read the folder when %s', async (_case, removed, listed, message) => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    if (removed) await rm(join(dir, removed))
    if (listed) {
      const graph = JSON.parse(await readFile(join(dir, 'workflow.json'), 'utf8'))
      graph.nodes[0] = listed
      await writeFile(join(dir, 'workflow.json'), JSON.stringify(graph))
    }
    await expect(readWorkflowDir(dir)).rejects.toThrow(message)
  })

  it.each([
    ['a node file holds null', 'nodes/charge.json', 'null', /needs an “id”/],
    ['the list of nodes holds null', 'workflow.json', null, /isn’t a valid workflow file/],
  ])('says so in words when %s', async (_case, file, content, message) => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    const graph = JSON.parse(await readFile(join(dir, 'workflow.json'), 'utf8'))
    graph.nodes[0] = null
    await writeFile(join(dir, file), content ?? JSON.stringify(graph))
    await expect(readWorkflowDir(dir)).rejects.toThrow(message)
  })

  it('still reads a folder whose nodes are in the graph file', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    const whole = toLocalFiles(ir).graph
    await writeFile(join(dir, 'workflow.json'), JSON.stringify(whole))
    await rm(join(dir, 'nodes'), { recursive: true })
    const read = await readWorkflowDir(dir)
    expect(read.files.graph.nodes.map((node) => node.id)).toEqual(ir.nodes.map((node) => node.id))
  })

  it('leaves a deleted step file to the rebuild, which names the node', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    await rm(join(dir, 'steps/charge.ts'))
    const read = await readWorkflowDir(dir)
    expect(fromLocalFiles(read.files)).toMatchObject({
      ok: false,
      errors: [{ file: 'steps/charge.ts', nodeId: 'charge' }],
    })
  })
})
