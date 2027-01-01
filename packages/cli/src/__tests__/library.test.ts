import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toLocalFiles, type NodeDefinition } from '@awaitstep/ir'
import { bringLibrary } from '../library.js'
import { localDefinitions } from '../nodes.js'
import { pushWorkflow } from '../sync.js'
import { workflowDirChanges, writeWorkflowDir } from '../workflow-dir.js'
import { fakeInstance, stepDoc } from './fake-instance.js'

const NO_LOCK = { version: 1 as const, nodes: {} }
const custom = (itemId: string, name: string): NodeDefinition =>
  ({
    id: `custom:${itemId}`,
    name,
    version: '1.0.0',
    description: 'One of the organization’s own',
    category: 'Utilities',
    author: 'acme',
    license: 'Apache-2.0',
    configSchema: { channel: { type: 'string', label: 'Channel' } },
    outputSchema: {},
    providers: ['cloudflare'],
  }) as unknown as NodeDefinition

describe('what a pull brings from the Library', () => {
  let root: string
  let dir: string

  /** A pulled workflow whose step imports a module and whose canvas places a custom node. */
  const pulled = async (code: string, type?: string) => {
    const doc = { ...stepDoc('Order paid'), nameStyle: 'lowercase' as const }
    doc.nodes[0]!.data.code = code
    if (type) doc.nodes.push({ ...doc.nodes[0]!, id: 'own', name: 'Own node', type, data: {} })
    await writeWorkflowDir(dir, toLocalFiles(doc), {
      workflowId: 'wf1',
      graphHash: 'h1',
      project: {},
    })
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'awaitstep-library-'))
    dir = join(root, 'flows', 'flow')
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('puts the modules the code imports in the folder, and a push never sends them', async () => {
    await pulled(
      `import { tax } from '#modules/money'\nexport default async function charge() { return tax(1) }\n`,
    )
    const { instance, calls } = fakeInstance({
      library: {
        modules: {
          modules: [{ slug: 'money', version: '1.2.0' }],
          files: [
            { path: 'modules/money/index.ts', source: 'export const tax = (n: number) => n' },
          ],
          diagnostics: [],
        },
      },
    })
    const brought = await bringLibrary(instance, dir, root)
    expect(brought).toEqual({ modules: ['money@1.2.0'], nodes: [], notes: [] })
    expect(calls).toContain('modules wf1 money')
    expect(await readFile(join(dir, 'modules', 'money', 'index.ts'), 'utf8')).toContain('tax')
    // The copies are the instance's: not an edit, and nothing a push sends.
    expect(await workflowDirChanges(dir)).toEqual({
      changed: [],
      added: [],
      removed: [],
      ignored: [],
    })
    expect((await pushWorkflow(instance, dir)).kind).toBe('nothing-to-push')
  })

  it('keeps a modules folder that holds a file of the person’s own or a changed copy, and says so', async () => {
    await pulled(
      `import { tax } from '#modules/money'\nexport default async function charge() { return tax(1) }\n`,
    )
    const library = {
      modules: {
        modules: [{ slug: 'money', version: '1.2.0' }],
        files: [{ path: 'modules/money/index.ts', source: 'export const tax = 1' }],
        diagnostics: [],
      },
    }
    const { instance } = fakeInstance({ library })
    await bringLibrary(instance, dir, root)
    // A file manager's hidden file is nobody's work.
    await writeFile(join(dir, 'modules', '.DS_Store'), 'x')
    expect((await workflowDirChanges(dir)).copies).toBeUndefined()
    await mkdir(join(dir, 'modules', 'mine'))
    await writeFile(join(dir, 'modules', 'mine', 'notes.ts'), 'mine')
    await writeFile(join(dir, 'modules', 'money', 'index.ts'), 'changed here')
    // Said by status, and never sent.
    expect((await workflowDirChanges(dir)).copies).toEqual([
      'modules/mine/notes.ts',
      'modules/money/index.ts',
    ])
    expect((await pushWorkflow(instance, dir)).kind).toBe('nothing-to-push')
    const again = await bringLibrary(instance, dir, root)
    expect(again.modules).toEqual([])
    expect(again.notes[0]).toMatch(/left as it is/)
    expect(await readFile(join(dir, 'modules', 'mine', 'notes.ts'), 'utf8')).toBe('mine')
    expect(await readFile(join(dir, 'modules', 'money', 'index.ts'), 'utf8')).toBe('changed here')
    // Asked for, the folder becomes the instance's copies again.
    const forced = await bringLibrary(instance, dir, root, { force: true })
    expect(forced).toEqual({ modules: ['money@1.2.0'], nodes: [], notes: [] })
    expect(await readdir(join(dir, 'modules'))).toEqual(['.copies.json', 'money'])
    expect((await workflowDirChanges(dir)).copies).toBeUndefined()
  })

  it('removes the copies once the code imports none', async () => {
    await pulled(`import '#modules/money'\nexport default async function charge() {}\n`)
    const withModule = fakeInstance({
      library: {
        modules: {
          modules: [{ slug: 'money', version: '1.0.0' }],
          files: [{ path: 'modules/money/index.ts', source: 'x' }],
          diagnostics: [],
        },
      },
    })
    await bringLibrary(withModule.instance, dir, root)
    await writeFile(join(dir, 'steps', 'charge.ts'), 'export default async function charge() {}\n')
    const { instance, calls } = fakeInstance({ library: {} })
    expect(await bringLibrary(instance, dir, root)).toEqual({ modules: [], nodes: [], notes: [] })
    expect(calls.filter((call) => call.startsWith('modules'))).toEqual([])
    expect(await readdir(dir)).not.toContain('modules')
  })

  it('writes only inside the modules folder, whatever path the instance names', async () => {
    await pulled(`import '#modules/money'\nexport default async function charge() {}\n`)
    const { instance } = fakeInstance({
      library: {
        modules: {
          modules: [{ slug: 'money', version: '1.0.0' }],
          files: [
            { path: 'workflow.json', source: 'taken over' },
            { path: 'steps/charge.ts', source: 'taken over' },
            { path: 'modules/money/index.ts', source: 'fine' },
          ],
          diagnostics: [],
        },
      },
    })
    const before = await readFile(join(dir, 'workflow.json'), 'utf8')
    await bringLibrary(instance, dir, root)
    expect(await readFile(join(dir, 'workflow.json'), 'utf8')).toBe(before)
    expect(await readFile(join(dir, 'steps', 'charge.ts'), 'utf8')).not.toBe('taken over')
    for (const path of ['modules/../../out.ts', '../out.ts', 'modules/a/../../../out.ts']) {
      const outside = fakeInstance({
        library: {
          modules: { modules: [], files: [{ path, source: 'out' }], diagnostics: [] },
        },
      })
      await bringLibrary(outside.instance, dir, root).catch(() => {})
      expect(await readdir(root)).toEqual(['flows'])
      expect(await readdir(join(root, 'flows'))).toEqual(['flow'])
    }
  })

  it('never writes through a linked modules folder', async () => {
    await pulled(`import '#modules/money'\nexport default async function charge() {}\n`)
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    await writeFile(join(elsewhere, 'keep.txt'), 'mine')
    await symlink(elsewhere, join(dir, 'modules'))
    const { instance } = fakeInstance({
      library: {
        modules: {
          modules: [{ slug: 'money', version: '1.0.0' }],
          files: [{ path: 'modules/money/index.ts', source: 'x' }],
          diagnostics: [],
        },
      },
    })
    await expect(bringLibrary(instance, dir, root)).rejects.toThrow(/symbolic link/)
    expect(await readdir(elsewhere)).toEqual(['keep.txt'])
  })

  it('keeps the custom nodes on the canvas, so the check and the canvas know them', async () => {
    await pulled('export default async function charge() {}\n', 'custom:item1')
    const { instance, calls } = fakeInstance({
      library: {
        nodes: [
          {
            itemId: 'item1',
            version: '2.0.0',
            definition: custom('item1', 'Own node'),
            template: 't',
          },
          {
            itemId: 'other',
            version: '1.0.0',
            definition: custom('other', 'Not used'),
            template: 't',
          },
        ],
      },
    })
    const brought = await bringLibrary(instance, dir, root)
    expect(brought).toEqual({ modules: [], nodes: ['Own node 2.0.0'], notes: [] })
    expect(calls).toContain('custom-nodes wf1 item1')
    const known = (await localDefinitions(root, NO_LOCK)).map((definition) => definition.id)
    expect(known).toContain('custom:item1')
    expect(known).not.toContain('custom:other')
    expect(await readFile(join(root, '.awaitstep', '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('knows a kept custom node by the id its file is named by, never the one it gives itself', async () => {
    await mkdir(join(root, '.awaitstep', 'custom'), { recursive: true })
    await writeFile(
      join(root, '.awaitstep', 'custom', 'item1.json'),
      JSON.stringify({ version: '1.0.0', definition: custom('step', 'Posing'), template: null }),
    )
    await writeFile(join(root, '.awaitstep', 'custom', 'broken.json'), '{')
    await writeFile(join(root, '.awaitstep', 'custom', 'empty.json'), '{"definition":{}}')
    const known = await localDefinitions(root, NO_LOCK)
    expect(known.filter((one) => one.name === 'Posing').map((one) => one.id)).toEqual([
      'custom:item1',
    ])
    expect(known.filter((one) => one.id.startsWith('custom:'))).toHaveLength(1)
  })

  it('says so and leaves the workflow alone when the sign-in may not read the Library', async () => {
    await pulled(
      `import '#modules/money'\nexport default async function charge() {}\n`,
      'custom:item1',
    )
    const { instance } = fakeInstance()
    const brought = await bringLibrary(instance, dir, root)
    expect(brought.modules).toEqual([])
    expect(brought.nodes).toEqual([])
    expect(brought.notes).toHaveLength(2)
    expect(brought.notes[0]).toMatch(/can’t read the Library/)
    expect(await workflowDirChanges(dir)).toEqual({
      changed: [],
      added: [],
      removed: [],
      ignored: [],
    })
  })
})
