import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ROOT_TSCONFIG, TYPES_DIR, TYPES_MARK, writeEditorTypes } from '../editor-types.js'

describe('the types an editor gets for workflow code', () => {
  let repo: string
  let root: string

  const workflow = async (path: string, runtime: unknown) => {
    const dir = join(root, path)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'state.json'), JSON.stringify({ workflowId: path, files: {} }))
    await writeFile(
      join(dir, 'workflow.ts'),
      `import { defineWorkflow } from '@awaitstep/cli'\nexport default defineWorkflow(${JSON.stringify({ name: 'Orders', ...(runtime !== undefined && { runtime }), flow: [] })})\n`,
    )
    return dir
  }
  const project = (path: string) => join(repo, TYPES_DIR, 'workflows', path)

  beforeEach(async () => {
    repo = await mkdtemp(join(tmpdir(), 'awaitstep-types-'))
    root = join(repo, 'flows')
    await mkdir(root)
  })
  afterEach(() => rm(repo, { recursive: true, force: true }))

  it('gives each workflow its own Env, from what its graph file declares', async () => {
    await workflow('acme/shop/live/orders', {
      provider: 'cloudflare',
      env: [{ name: 'CHARGE_TOKEN', secret: true }],
      resources: [
        { name: 'CACHE', kind: 'kv' },
        { name: 'MODEL', kind: 'ai' },
      ],
    })
    await workflow('acme/shop/live/plain', {})

    const result = await writeEditorTypes(repo, root)

    expect(result).toMatchObject({ workflows: 2, rootWritten: true })
    const orders = await readFile(join(project('acme/shop/live/orders'), 'env.d.ts'), 'utf8')
    expect(orders).toContain('CHARGE_TOKEN: string;')
    expect(orders).toContain('CACHE: KVNamespace;')
    expect(orders).toContain('MODEL: any;')
    const plain = await readFile(join(project('acme/shop/live/plain'), 'env.d.ts'), 'utf8')
    expect(plain).not.toContain('CHARGE_TOKEN')
    // No runtime named: nothing of a provider's is assumed.
    expect(plain).not.toContain('WORKFLOW')
  })

  it('declares what the code reads bare: env, event, each node by its name and what inline steps declare', async () => {
    const dir = await workflow('acme/shop/live/orders', { env: [{ name: 'TOKEN' }] })
    await writeFile(
      join(dir, 'workflow.ts'),
      [
        "import { defineWorkflow, step } from '@awaitstep/cli'",
        "import addTotal from './steps/add-total'",
        'export default defineWorkflow({',
        "  name: 'Orders',",
        '  flow: [',
        "    step('a', { name: 'Fetch order', code: './steps/fetch-order.ts' }),",
        "    step('b', { name: 'Add total', code: addTotal, inline: true }),",
        '  ],',
        '})',
        '',
      ].join('\n'),
    )
    await mkdir(join(dir, 'steps'))
    await writeFile(
      join(dir, 'steps/add-total.ts'),
      "import { inline } from '@awaitstep/cli'\n\nexport default inline(async () => {\n  let total = fetch_order.total\n  const tax = 2\n})\n",
    )

    await writeEditorTypes(repo, root)

    const env = await readFile(join(project('acme/shop/live/orders'), 'env.d.ts'), 'utf8')
    expect(env).toContain('declare const env: Env;')
    expect(env).toContain('declare const event: {')
    expect(env).toContain('declare const fetch_order: any;')
    expect(env).toContain('declare let total: any;')
    expect(env).toContain('declare const tax: any;')
  })

  it.each([
    ['a step imports a module of the runtime', "import { env } from 'cloudflare:workers'", {}],
    [
      'a resource is of a kind only that runtime has',
      'export default 1',
      { resources: [{ name: 'CACHE', kind: 'kv' }] },
    ],
  ])(
    'writes a runtime’s types for a workflow that names none when %s',
    async (_, code, runtime) => {
      const dir = await workflow('acme/shop/live/orders', runtime)
      await mkdir(join(dir, 'steps'))
      await writeFile(join(dir, 'steps/read.ts'), code)

      await writeEditorTypes(repo, root)

      const settings = await readFile(join(project('acme/shop/live/orders'), ROOT_TSCONFIG), 'utf8')
      expect(settings).toContain('cloudflare.d.ts')
    },
  )

  it('doesn’t take an installed package’s code for the workflow’s own', async () => {
    const dir = await workflow('acme/shop/live/orders', {})
    await mkdir(join(dir, 'node_modules/pkg'), { recursive: true })
    await writeFile(join(dir, 'node_modules/pkg/index.js'), "import 'cloudflare:workers'")

    await writeEditorTypes(repo, root)

    const settings = await readFile(join(project('acme/shop/live/orders'), ROOT_TSCONFIG), 'utf8')
    expect(settings).not.toContain('cloudflare.d.ts')
  })

  it('reads a damaged workflow file as declaring nothing, never as a failure', async () => {
    await workflow('acme/shop/live/orders', {
      provider: 'constructor',
      env: [{ name: 7 }, null, { name: 'TOKEN' }],
      resources: [{ name: 'CACHE', kind: 'kv', resourceName: 5 }],
    })

    const result = await writeEditorTypes(repo, root)

    expect(result.workflows).toBe(1)
    const env = await readFile(join(project('acme/shop/live/orders'), 'env.d.ts'), 'utf8')
    expect(env).toContain('TOKEN: string;')
    expect(env).not.toContain('CACHE')
  })

  it('leaves a tsconfig.json of the person’s own alone and says so', async () => {
    await workflow('acme/shop/live/orders', {})
    const own = '{ "compilerOptions": { "strict": true } }\n'
    await writeFile(join(root, ROOT_TSCONFIG), own)

    const result = await writeEditorTypes(repo, root)

    expect(result.rootWritten).toBe(false)
    expect(await readFile(join(root, ROOT_TSCONFIG), 'utf8')).toBe(own)
  })

  it('replaces what an earlier run wrote, so a removed workflow leaves no project behind', async () => {
    const gone = await workflow('acme/shop/live/gone', {})
    await workflow('acme/shop/live/kept', {})
    await writeEditorTypes(repo, root)
    await rm(gone, { recursive: true })

    await writeEditorTypes(repo, root)

    expect(await readdir(join(repo, TYPES_DIR, 'workflows/acme/shop/live'))).toEqual(['kept'])
    const settings = await readFile(join(root, ROOT_TSCONFIG), 'utf8')
    expect(settings.startsWith(TYPES_MARK)).toBe(true)
    expect(settings).toContain('workflows/acme/shop/live/kept')
    expect(settings).not.toContain('gone')
  })

  it('writes nothing into a workflow folder, so nothing of it is ever pushed', async () => {
    const dir = await workflow('acme/shop/live/orders', { provider: 'cloudflare' })
    const before = await readdir(dir)

    await writeEditorTypes(repo, root)

    expect(await readdir(dir)).toEqual(before)
  })
})
