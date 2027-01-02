import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fromLocalFiles, toLocalFiles, type ArtifactIR } from '@awaitstep/ir'
import { readWorkflowDir, workflowDirChanges, writeWorkflowDir } from '../workflow-dir.js'

const ir: ArtifactIR = {
  kind: 'workflow',
  irVersion: 4,
  nameStyle: 'lowercase',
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
// The instance holds the one project file the document names.
const pulled = { workflowId: 'wf1', graphHash: 'hash1', project: { 'handlers/fetch.ts': 'h' } }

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

  const edit = async (from: string, to: string) => {
    const text = await readFile(join(dir, 'workflow.ts'), 'utf8')
    expect(text).toContain(from)
    await writeFile(join(dir, 'workflow.ts'), text.replace(from, to))
  }

  it('never reads a file the workflow names outside the folder', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    await writeFile(join(dir, '..', 'secret.ts'), 'SECRET')
    // Named as text, it is read as a path that leads out; imported, the file is refused.
    await edit('code: charge', "code: './../secret.ts'")
    const read = await readWorkflowDir(dir)
    expect(JSON.stringify(read.texts)).not.toContain('SECRET')
    expect(fromLocalFiles(read.files)).toMatchObject({
      ok: false,
      errors: [{ file: '../secret.ts', nodeId: 'charge' }],
    })
  })

  it('keeps the workflow in one file: an edit there is the workflow’s, and no project file', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    await expect(readFile(join(dir, 'workflow.json'), 'utf8')).rejects.toThrow()
    await edit("name: 'Charge'", "name: 'Charge the card'")
    const read = await readWorkflowDir(dir)
    expect(read.files.graph.nodes.find((one) => one.id === 'charge')?.name).toBe('Charge the card')
    expect(Object.keys(read.files.sources)).toEqual(['handlers/fetch.ts', 'steps/charge.ts'])
    expect((await workflowDirChanges(dir)).changed).toEqual(['workflow.ts'])
  })

  it('keeps the id of a connection through a read, though the file names none', async () => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    expect(await readFile(join(dir, 'workflow.ts'), 'utf8')).not.toContain('e1')
    expect((await readWorkflowDir(dir)).files.graph.edges).toEqual([
      { id: 'e1', from: 'charge', to: 'wait' },
    ])
  })

  it.each([
    ['is missing', null, /workflow\.ts is missing/],
    ['holds code that would have to run', "name: 'Charge'", /workflow\.ts:\d+: Only plain values/],
  ])('refuses to read the folder when the workflow file %s', async (_case, broken, message) => {
    await writeWorkflowDir(dir, toLocalFiles(ir), pulled)
    if (broken) await edit(broken, 'name: process.env.NAME')
    else await rm(join(dir, 'workflow.ts'))
    await expect(readWorkflowDir(dir)).rejects.toThrow(message)
  })

  it('refuses to write a workflow whose own project file is named workflow.ts', async () => {
    const files = toLocalFiles(ir)
    files.sources['workflow.ts'] = 'export default 1\n'
    await expect(writeWorkflowDir(dir, files, pulled)).rejects.toThrow(/Rename that file/)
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
