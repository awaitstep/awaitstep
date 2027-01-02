import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lowercaseAll } from '../lowercase.js'
import { fetchWorkflow, pullWorkflow, pushWorkflow } from '../sync.js'
import { readState, startWorkflowDir } from '../workflow-dir.js'
import { newWorkflowFiles } from '../workflow-new.js'
import { fakeInstance } from './fake-instance.js'

const EDITED = 'export default async function charge() { return 1 }\n'
const editStep = (dir: string) => writeFile(join(dir, 'steps/charge.ts'), EDITED)
const text = (dir: string, path: string) => readFile(join(dir, path), 'utf8')

let dir: string
let outside: string
beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'awaitstep-sync-')), 'order-paid')
  outside = await mkdtemp(join(tmpdir(), 'awaitstep-outside-'))
})
afterEach(async () => {
  await rm(join(dir, '..'), { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

const edit = async (dir: string, from: string, to: string) => {
  const written = await text(dir, 'workflow.ts')
  expect(written).toContain(from)
  await writeFile(join(dir, 'workflow.ts'), written.replace(from, to))
}

/** The workflow file with more nodes at the end of its flow, which may be written on one line. */
const withMore = (text: string, more: string) =>
  text.includes('\n  ],\n')
    ? text.replace(/\n {2}\],\n(?![\s\S]*\n {2}\],\n)/, `\n${more}  ],\n`)
    : text.replace(
        / {2}flow: \[(.*)\],\n\}\)/s,
        (_all, one: string) => `  flow: [\n    ${one},\n${more}  ],\n})`,
      )

describe('file names', () => {
  it('names a step’s code after its node, and still pushes the code to the node', async () => {
    const { instance, workflows } = fakeInstance()
    workflows.get('wf1')!.ir.nodes[0]!.name = 'Charge the card'
    await pullWorkflow(instance, 'wf1', dir)
    const written = await text(dir, 'workflow.ts')
    expect(written).toContain("step('charge', {")
    expect(written).toContain("name: 'Charge the card',")
    expect(written).toContain("import chargeTheCard from './steps/charge-the-card'")
    expect(written).toContain('code: chargeTheCard')
    await writeFile(join(dir, 'steps/charge-the-card.ts'), EDITED)
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(workflows.get('wf1')!.ir.nodes[0]?.data['code']).toBe(EDITED)
  })

  it('keeps a code file’s name on later pulls: one a person gave it, and through a rename of the node', async () => {
    const { instance, workflows } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    // The person renames the file and says so where it is named.
    await rm(join(dir, 'steps/charge.ts'))
    await writeFile(join(dir, 'steps/bill.ts'), EDITED)
    await edit(dir, "from './steps/charge'", "from './steps/bill'")
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(workflows.get('wf1')!.ir.nodes[0]).toMatchObject({
      id: 'charge',
      data: { code: EDITED },
    })

    workflows.get('wf1')!.ir.nodes[0]!.name = 'Renamed on the instance'
    await pullWorkflow(instance, 'wf1', dir, { force: true })
    const written = await text(dir, 'workflow.ts')
    expect(written).toContain("name: 'Renamed on the instance',")
    expect(written).toContain("import bill from './steps/bill'")
    expect(await text(dir, 'steps/bill.ts')).toBe(EDITED)
  })
})

describe('an inline step', () => {
  const LINES = "import { sum } from '#modules/sums'\nconst total = sum(1, 2)\nreturn { total }"

  it('is a function in its file, and the lines inside it on the instance', async () => {
    const { instance, workflows } = fakeInstance()
    const node = workflows.get('wf1')!.ir.nodes[0]!
    node.data = { ...node.data, code: LINES, inline: true }
    await pullWorkflow(instance, 'wf1', dir)

    const file = await text(dir, 'steps/charge.ts')
    expect(file).toContain("import { inline } from '@awaitstep/cli'")
    expect(file).toContain('export default inline(async () => {\n  const total = sum(1, 2)')
    expect(await text(dir, 'workflow.ts')).toContain("import charge from './steps/charge'")
    // Nothing was edited: the wrapper is no change.
    expect(await fetchWorkflow(instance, dir)).toEqual({ behind: false, local: false })
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'nothing-to-push' })

    await writeFile(join(dir, 'steps/charge.ts'), file.replace('sum(1, 2)', 'sum(3, 4)'))
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(workflows.get('wf1')!.ir.nodes[0]?.data['code']).toBe(LINES.replace('1, 2', '3, 4'))
  })
})

describe('an older workflow moved to lowercase names', () => {
  it('is rewritten in its files, and pushed as lowercase like any other edit', async () => {
    const { instance, workflows } = fakeInstance()
    const ir = workflows.get('wf1')!.ir!
    delete ir.nameStyle
    ir.nodes[0]!.data = { code: 'export default async function Charge() {}\n' }
    ir.nodes.push({
      id: 'tell',
      type: 'http_request',
      name: 'Tell',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      data: { method: 'GET', url: 'https://example.com/{{Charge.id}}' },
    } as (typeof ir.nodes)[number])
    ir.edges.push({ id: 'e1', source: 'charge', target: 'tell' })
    await pullWorkflow(instance, 'wf1', dir)
    expect(await text(dir, 'workflow.ts')).toContain("nameStyle: 'typed'")

    const root = join(dir, '..')
    const [line] = await lowercaseAll(root, dir)
    expect(line).toMatchObject({
      renamed: [
        { nodeId: 'charge', from: 'Charge', to: 'charge' },
        { nodeId: 'tell', from: 'Tell', to: 'tell' },
      ],
      unsure: [],
    })
    expect(line!.written.sort()).toEqual(['steps/charge.ts', 'workflow.ts'])
    const written = await text(dir, 'workflow.ts')
    expect(written).not.toContain('nameStyle')
    expect(written).toContain('{{charge.id}}')
    expect(await text(dir, 'steps/charge.ts')).toContain('function charge()')

    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    const saved = workflows.get('wf1')!.ir!
    expect(saved.nameStyle).toBe('lowercase')
    expect(saved.nodes[1]!.data['url']).toBe('https://example.com/{{charge.id}}')
    // A second run finds nothing to do.
    expect(await lowercaseAll(root, dir)).toMatchObject([{ already: true, written: [] }])
  })

  const older = async () => {
    const { instance, workflows } = fakeInstance()
    const ir = workflows.get('wf1')!.ir!
    delete ir.nameStyle
    ir.nodes[0]!.data = { code: 'export default async function Charge() {}\n' }
    await pullWorkflow(instance, 'wf1', dir)
  }

  it('writes only the workflow’s file and its steps, whatever the workflow’s file lists', async () => {
    await older()
    await edit(
      dir,
      'defineWorkflow({',
      "defineWorkflow({\n  runtime: { files: [{ path: 'notes.md', source: 'GONE' }] },",
    )
    await writeFile(join(dir, 'notes.md'), 'mine\n')
    const state = await text(dir, 'state.json')
    const [line] = await lowercaseAll(join(dir, '..'), dir)
    expect(line!.problem).toBeUndefined()
    expect(line!.written.sort()).toEqual(['steps/charge.ts', 'workflow.ts'])
    expect(await text(dir, 'notes.md')).toBe('mine\n')
    expect(await text(dir, 'state.json')).toBe(state)
  })

  it('leaves a folder outside the workflows folder as it is', async () => {
    await older()
    const before = await text(dir, 'workflow.ts')
    const [line] = await lowercaseAll(join(dir, 'steps'), dir)
    expect(line!.problem).toBeDefined()
    expect(await text(dir, 'workflow.ts')).toBe(before)
  })

  it('changes nothing when one of its files can’t be written', async () => {
    await older()
    const before = await text(dir, 'steps/charge.ts')
    await chmod(join(dir, 'workflow.ts'), 0o444)
    const [line] = await lowercaseAll(join(dir, '..'), dir)
    await chmod(join(dir, 'workflow.ts'), 0o644)
    // Someone who may write anything (root) is not stopped by the file's mode.
    if (line!.problem) expect(await text(dir, 'steps/charge.ts')).toBe(before)
    else expect(line!.written).toContain('workflow.ts')
  })
})

describe('a pull over a workflow file someone wrote', () => {
  it('keeps the file, comments and all, while the workflow is the same on the instance', async () => {
    const { instance, workflows } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await edit(dir, 'export default', '// Charges the card once.\nexport default')
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(await pullWorkflow(instance, 'wf1', dir)).toMatchObject({ kind: 'pulled' })
    expect(await text(dir, 'workflow.ts')).toContain('// Charges the card once.')

    workflows.get('wf1')!.ir.nodes[0]!.name = 'Renamed on the instance'
    await pullWorkflow(instance, 'wf1', dir, { force: true })
    const written = await text(dir, 'workflow.ts')
    expect(written).toContain("name: 'Renamed on the instance',")
    expect(written).not.toContain('// Charges the card once.')
  })
})

describe('a workflow started here', () => {
  const place = async () => ({ projectId: 'p1', workspaceId: 'w1' })
  const start = (kind: 'workflow' | 'script' = 'workflow') =>
    startWorkflowDir(dir, newWorkflowFiles('Order follow-up', kind, '2027-01-01T00:00:00.000Z'))
  const idIn = async () => {
    const state = await readState(dir)
    return state.kind === 'ok' ? state.state.workflowId : null
  }

  it('is created in its workspace by the first push, with its kind, and saved as its first version', async () => {
    const { instance, workflows, calls } = fakeInstance({ workflows: [] })
    expect(await start('script')).toBe(true)
    expect(await fetchWorkflow(instance, dir)).toEqual({ behind: false, local: true })
    expect(calls).toEqual([])

    expect(await pushWorkflow(instance, dir, { place })).toMatchObject({
      kind: 'pushed',
      created: true,
    })
    expect(calls[0]).toBe('create p1 w1 script Order follow-up')
    const made = workflows.get((await idIn())!)!
    expect(made.ir).toMatchObject({
      kind: 'script',
      irVersion: 4,
      nameStyle: 'lowercase',
      entryNodeId: 'first_step',
      nodes: [{ id: 'first_step', type: 'step', provider: 'cloudflare' }],
    })
    expect(await pushWorkflow(instance, dir, { place })).toEqual({ kind: 'nothing-to-push' })
    expect(calls.filter((call) => call.startsWith('create'))).toHaveLength(1)
  })

  it('creates nothing while its folder is in no workspace, or its files make no workflow', async () => {
    const { instance, calls } = fakeInstance({ workflows: [] })
    await start()
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'refused' })
    expect(await pushWorkflow(instance, dir, { place: async () => null })).toMatchObject({
      kind: 'refused',
    })
    await rm(join(dir, 'steps/first-step.ts'))
    expect(await pushWorkflow(instance, dir, { place })).toMatchObject({ kind: 'invalid-files' })
    expect(calls).toEqual([])
    expect(await idIn()).toBe('')
  })

  it('is created once when the first push is cut off before its save, and the next push saves it', async () => {
    const { instance, workflows, calls } = fakeInstance({ workflows: [] })
    await start()
    const save = instance.push
    instance.push = async () => {
      throw new Error('connection lost')
    }
    await expect(pushWorkflow(instance, dir, { place })).rejects.toThrow('connection lost')
    const id = (await idIn())!
    expect(workflows.get(id)!.ir).toBeNull()

    instance.push = save
    expect(await pushWorkflow(instance, dir, { place })).toMatchObject({ kind: 'pushed' })
    expect(calls.filter((call) => call.startsWith('create'))).toHaveLength(1)
    expect(workflows.get(id)!.ir).not.toBeNull()
  })

  it('does not save over a first version someone else made of it meanwhile', async () => {
    const { instance, workflows, saveElsewhere } = fakeInstance({ workflows: [] })
    await start()
    const save = instance.push
    instance.push = async () => {
      throw new Error('connection lost')
    }
    await expect(pushWorkflow(instance, dir, { place })).rejects.toThrow()
    instance.push = save
    const id = (await idIn())!
    saveElsewhere(id)
    expect(await pushWorkflow(instance, dir, { place })).toMatchObject({ kind: 'moved-on' })
    expect(workflows.get(id)!.ir).toBeNull()
  })

  it('takes the files the instance adds with the first save, so the folder is what the instance holds', async () => {
    const { instance, workflows } = fakeInstance({ workflows: [] })
    await start('script')
    const save = instance.push
    instance.push = async (id, ir, base) => {
      const outcome = await save(id, ir, base)
      workflows.get(id)!.files.set('handlers/fetch.ts', 'export default {}\n')
      return outcome
    }
    expect(await pushWorkflow(instance, dir, { place })).toMatchObject({ kind: 'pushed' })
    expect(await text(dir, 'handlers/fetch.ts')).toBe('export default {}\n')
    expect(await fetchWorkflow(instance, dir)).toEqual({ behind: false, local: false })
    expect(await pushWorkflow(instance, dir, { place })).toEqual({ kind: 'nothing-to-push' })
  })

  it('is not started in a folder that already holds something', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'notes.md'), 'mine\n')
    expect(await start()).toBe(false)
    expect(await text(dir, 'notes.md')).toBe('mine\n')
  })
})

describe('nodes of one name', () => {
  it('stay listed in the instance’s order through a pull, an edit and a push, whatever order they run in', async () => {
    const { instance, workflows } = fakeInstance()
    const workflow = workflows.get('wf1')!
    const get = (id: string) => ({
      id,
      type: 'sleep',
      name: 'Get',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      data: { duration: '1 second' },
    })
    // Listed k1 then k3, but k3 runs first: generated code calls k1 `get` and k3 `get_2`.
    workflow.ir = {
      ...workflow.ir,
      nodes: [get('k1'), get('k3')],
      edges: [{ id: 'e1', source: 'k3', target: 'k1' }],
      entryNodeId: 'k3',
    }
    await pullWorkflow(instance, 'wf1', dir)
    expect((await text(dir, 'workflow.ts')).indexOf("'k3'")).toBeLessThan(
      (await text(dir, 'workflow.ts')).indexOf("'k1'"),
    )
    await edit(dir, "duration: '1 second'", "duration: '2 seconds'")
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(workflows.get('wf1')!.ir.nodes.map((node) => node.id)).toEqual(['k1', 'k3'])
    expect(workflows.get('wf1')!.ir.edges).toEqual([{ id: 'e1', source: 'k3', target: 'k1' }])
  })
})

describe('push', () => {
  it('saves an edited step against the hash it was pulled at, then has nothing left to push', async () => {
    const { instance, workflows, calls } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await editStep(dir)
    expect(await pushWorkflow(instance, dir)).toEqual({ kind: 'pushed', graphHash: 'h2' })
    expect(workflows.get('wf1')!.ir.nodes[0]?.data['code']).toBe(EDITED)
    const before = calls.length
    expect(await pushWorkflow(instance, dir)).toEqual({ kind: 'nothing-to-push' })
    expect(calls).toHaveLength(before)
  })

  it('saves an edit of the workflow file as the graph, and sends it as no project file', async () => {
    const { instance, workflows, calls } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await edit(dir, "name: 'Charge'", "name: 'Charge it'")
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(workflows.get('wf1')!.ir.nodes.map((one) => one.name)).toContain('Charge it')
    expect(calls.filter((call) => call.startsWith('write'))).toEqual([])
  })

  it('pushes a node added to the flow, connected by where it is written', async () => {
    const { instance, workflows } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    const written = await text(dir, 'workflow.ts')
    await writeFile(
      join(dir, 'workflow.ts'),
      withMore(written, "    sleep('rest', { name: 'Rest', duration: '1 minute' }),\n").replace(
        'import { defineWorkflow, ',
        'import { defineWorkflow, sleep as sleep, ',
      ),
    )
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    const saved = workflows.get('wf1')!.ir
    const last = saved.nodes.at(-2)!.id
    expect(saved.nodes.at(-1)).toMatchObject({ id: 'rest', type: 'sleep', version: '1.0.0' })
    expect(saved.edges.at(-1)).toMatchObject({ source: last, target: 'rest' })
  })

  it('refuses to push a workflow file it can’t read, and names the line', async () => {
    const { instance, calls } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await edit(dir, "name: 'Charge'", 'name: nameOf()')
    const before = calls.length
    await expect(pushWorkflow(instance, dir)).rejects.toThrow(/workflow\.ts:\d+: Only plain values/)
    expect(calls).toHaveLength(before)
  })

  it('saves an edited project file on the instance, where a save of the graph would drop it', async () => {
    const { instance, workflows, calls } = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'export const x = 1\n' } }],
    })
    await pullWorkflow(instance, 'wf1', dir)
    await writeFile(join(dir, 'lib/x.ts'), 'export const x = 2\n')
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(workflows.get('wf1')!.files.get('lib/x.ts')).toBe('export const x = 2\n')
    // The graph did not change, so it is not saved again.
    expect(calls.filter((call) => call.startsWith('save'))).toEqual([])
    expect(calls.at(-1)).toBe('commit wf1')
    expect(await pullWorkflow(instance, 'wf1', dir)).toMatchObject({ kind: 'pulled' })
    expect(await text(dir, 'lib/x.ts')).toBe('export const x = 2\n')
  })

  it('sends a new file as a project file, and a removed one as a delete', async () => {
    const { instance, workflows } = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/old.ts': 'old\n' } }],
    })
    await pullWorkflow(instance, 'wf1', dir)
    await mkdir(join(dir, 'lib'), { recursive: true })
    await writeFile(join(dir, 'lib/new.ts'), 'new\n')
    await rm(join(dir, 'lib/old.ts'))
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
    expect([...workflows.get('wf1')!.files]).toEqual([['lib/new.ts', 'new\n']])
    expect(await pushWorkflow(instance, dir)).toEqual({ kind: 'nothing-to-push' })
  })

  it.each([
    [
      'the graph was saved there',
      (fake: ReturnType<typeof fakeInstance>) => fake.saveElsewhere('wf1'),
    ],
    [
      'the same file was changed there',
      (fake: ReturnType<typeof fakeInstance>) =>
        fake.workflows.get('wf1')!.files.set('lib/x.ts', 'theirs\n'),
    ],
  ])('writes nothing on the instance when %s since the pull', async (_what, elsewhere) => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'export const x = 1\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await editStep(dir)
    await writeFile(join(dir, 'lib/x.ts'), 'mine\n')
    elsewhere(fake)
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'moved-on' })
    expect(fake.calls.filter((call) => /^(save|write|delete|commit)/.test(call))).toEqual([])
    expect(await text(dir, 'lib/x.ts')).toBe('mine\n')
  })

  it('does not take a teammate’s save for its own when one lands before the commit', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'export const x = 1\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await writeFile(join(dir, 'lib/x.ts'), 'mine\n')
    const write = fake.instance.writeFile.bind(fake.instance)
    fake.instance.writeFile = async (...args) => {
      const outcome = await write(...args)
      fake.saveElsewhere('wf1')
      return outcome
    }
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'partly' })
    // Their save is still news here: fetch says so, and a push of the graph is refused.
    expect(await fetchWorkflow(fake.instance, dir)).toMatchObject({ behind: true })
    await editStep(dir)
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'moved-on' })
  })

  it('knows what already landed when the connection drops halfway', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'export const x = 1\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await editStep(dir)
    await writeFile(join(dir, 'lib/x.ts'), 'mine\n')
    const write = fake.instance.writeFile.bind(fake.instance)
    fake.instance.writeFile = async () => {
      throw new Error('fetch failed')
    }
    await expect(pushWorkflow(fake.instance, dir)).rejects.toThrow('fetch failed')
    fake.instance.writeFile = write
    // The graph is not sent again, and is not taken for someone else's save.
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(fake.calls.filter((call) => call.startsWith('save'))).toHaveLength(1)
    expect(fake.workflows.get('wf1')!.files.get('lib/x.ts')).toBe('mine\n')
  })

  it('commits on the next push what a refused commit left out of the version', async () => {
    const fake = fakeInstance()
    await pullWorkflow(fake.instance, 'wf1', dir)
    await mkdir(join(dir, 'lib'), { recursive: true })
    await writeFile(join(dir, 'lib/new.ts'), 'new\n')
    const commit = fake.instance.commit.bind(fake.instance)
    fake.instance.commit = async () => ({
      kind: 'refused',
      status: 429,
      message: 'Too many requests',
      details: [],
    })
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'partly' })
    fake.instance.commit = commit
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(fake.calls.at(-1)).toBe('commit wf1')
    expect(await pushWorkflow(fake.instance, dir)).toEqual({ kind: 'nothing-to-push' })
  })

  it('keeps an edited entry file when the same push adds what makes the instance rewrite stock ones', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'handlers/fetch.ts': 'stock a\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await editStep(dir)
    await writeFile(join(dir, 'handlers/fetch.ts'), 'mine\n')
    // As the instance does when a Trigger is added: an entry file still holding stock code is swapped.
    const save = fake.instance.push.bind(fake.instance)
    fake.instance.push = async (...args) => {
      const outcome = await save(...args)
      const stored = fake.workflows.get('wf1')!.files
      if (stored.get('handlers/fetch.ts') === 'stock a\n')
        stored.set('handlers/fetch.ts', 'stock b\n')
      return outcome
    }
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(fake.workflows.get('wf1')!.files.get('handlers/fetch.ts')).toBe('mine\n')
    expect(await pushWorkflow(fake.instance, dir)).toEqual({ kind: 'nothing-to-push' })
  })

  it('never writes over a teammate’s edit of an entry file, even with a graph change to send', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'handlers/fetch.ts': 'stock a\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await editStep(dir)
    await writeFile(join(dir, 'handlers/fetch.ts'), 'mine\n')
    // Their write lands after this push looked at the instance and before it sends anything.
    const project = fake.instance.project.bind(fake.instance)
    fake.instance.project = async (id) => {
      const state = await project(id)
      fake.workflows.get('wf1')!.files.set('handlers/fetch.ts', 'theirs\n')
      return state
    }
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'moved-on' })
    expect(fake.workflows.get('wf1')!.files.get('handlers/fetch.ts')).toBe('theirs\n')
    expect(fake.calls.filter((call) => call.startsWith('save'))).toEqual([])
  })

  it('sends nothing, not even an edited entry file, when the files make no document', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'handlers/fetch.ts': 'stock a\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await writeFile(join(dir, 'handlers/fetch.ts'), 'mine\n')
    await rm(join(dir, 'steps/charge.ts'))
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'invalid-files' })
    expect(fake.workflows.get('wf1')!.files.get('handlers/fetch.ts')).toBe('stock a\n')
  })

  it('says partly, naming the entry file, when the instance refuses the graph after it', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'handlers/fetch.ts': 'stock a\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await editStep(dir)
    await writeFile(join(dir, 'handlers/fetch.ts'), 'mine\n')
    fake.instance.push = async () => ({
      kind: 'refused',
      status: 400,
      message: 'Invalid IR',
      details: [],
    })
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({
      kind: 'partly',
      landed: ['handlers/fetch.ts'],
    })
  })

  it('remembers the project a workflow was pulled from, and names it on every later call', async () => {
    const fake = fakeInstance()
    const named: (string | undefined)[] = []
    fake.instance.within = (projectId) => {
      named.push(projectId)
      return fake.instance
    }
    await pullWorkflow(fake.instance, 'wf1', dir, { projectId: 'p1' })
    await editStep(dir)
    await pushWorkflow(fake.instance, dir)
    await fetchWorkflow(fake.instance, dir)
    expect(named).toEqual(['p1', 'p1', 'p1'])
  })

  it('removes the old path before writing the new one when a file is renamed', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.js': 'export const x = 1\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    await rm(join(dir, 'lib/x.js'))
    await writeFile(join(dir, 'lib/x.ts'), 'export const x = 1\n')
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'pushed' })
    const sent = fake.calls.filter((call) => /^(write|delete) /.test(call))
    expect(sent).toEqual(['delete wf1 lib/x.js', 'write wf1 lib/x.ts'])
  })

  it('works in a folder where packages were installed, links and all', async () => {
    const fake = fakeInstance()
    await pullWorkflow(fake.instance, 'wf1', dir)
    await mkdir(join(dir, 'node_modules/.bin'), { recursive: true })
    await symlink(tmpdir(), join(dir, 'node_modules/zod'))
    await editStep(dir)
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(await pullWorkflow(fake.instance, 'wf1', dir)).toMatchObject({ kind: 'pulled' })
  })

  it('keeps an edit made while the pull was waiting on the instance', async () => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'export const x = 1\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    fake.saveElsewhere('wf1')
    const read = fake.instance.pull.bind(fake.instance)
    fake.instance.pull = async (id) => {
      await writeFile(join(dir, 'lib/x.ts'), 'mine\n')
      await writeFile(join(dir, 'lib/new.ts'), 'new\n')
      return read(id)
    }
    expect(await pullWorkflow(fake.instance, 'wf1', dir)).toMatchObject({ kind: 'local-changes' })
    expect(await text(dir, 'lib/x.ts')).toBe('mine\n')
    expect(await text(dir, 'lib/new.ts')).toBe('new\n')
  })

  it('still commits after a pull what an earlier refused commit left out of the version', async () => {
    const fake = fakeInstance()
    await pullWorkflow(fake.instance, 'wf1', dir)
    await mkdir(join(dir, 'lib'), { recursive: true })
    await writeFile(join(dir, 'lib/new.ts'), 'new\n')
    const commit = fake.instance.commit.bind(fake.instance)
    fake.instance.commit = async () => ({
      kind: 'refused',
      status: 429,
      message: 'Too many requests',
      details: [],
    })
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'partly' })
    fake.instance.commit = commit
    expect(await pullWorkflow(fake.instance, 'wf1', dir)).toMatchObject({ kind: 'pulled' })
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(fake.calls.at(-1)).toBe('commit wf1')
  })

  it('leaves a file the instance would refuse where it is, and still pushes', async () => {
    const fake = fakeInstance()
    await pullWorkflow(fake.instance, 'wf1', dir)
    await writeFile(join(dir, '.DS_Store'), 'finder')
    await editStep(dir)
    expect(await pushWorkflow(fake.instance, dir)).toMatchObject({ kind: 'pushed' })
    expect(fake.calls.filter((call) => call.startsWith('write'))).toEqual([])
    expect(await text(dir, '.DS_Store')).toBe('finder')
  })

  it('leaves an edit made while the push was under way as an edit', async () => {
    const { instance } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await editStep(dir)
    const save = instance.push.bind(instance)
    instance.push = async (...args) => {
      const outcome = await save(...args)
      await writeFile(
        join(dir, 'steps/charge.ts'),
        'export default async function charge() { return 2 }\n',
      )
      return outcome
    }
    await pushWorkflow(instance, dir)
    expect(await text(dir, 'steps/charge.ts')).toContain('return 2')
    instance.push = save
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'pushed' })
  })

  it('sends nothing when a step file is gone, and names the node', async () => {
    const { instance, calls } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await rm(join(dir, 'steps/charge.ts'))
    expect(await pushWorkflow(instance, dir)).toMatchObject({
      kind: 'invalid-files',
      details: [{ nodeId: 'charge' }],
    })
    expect(calls.filter((call) => call.startsWith('save'))).toEqual([])
  })

  it.each([
    ['a conflict marker', '<<<<<<< HEAD\n{}\n'],
    ['no graph hash', JSON.stringify({ workflowId: 'wf1', files: {}, project: {} })],
  ])('refuses to push from a state.json with %s', async (_what, state) => {
    const { instance, calls } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await editStep(dir)
    await writeFile(join(dir, 'state.json'), state)
    const before = calls.length
    await expect(pushWorkflow(instance, dir)).rejects.toThrow(/state\.json is missing or damaged/)
    expect(calls).toHaveLength(before)
  })

  it('does not follow a link: a file from outside the folder is never sent', async () => {
    const { instance, calls } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await writeFile(join(outside, 'key'), 'PRIVATE KEY')
    await rm(join(dir, 'steps/charge.ts'))
    await symlink(join(outside, 'key'), join(dir, 'steps/charge.ts'))
    const before = calls.length
    await expect(pushWorkflow(instance, dir)).rejects.toThrow(/is a symbolic link/)
    expect(calls).toHaveLength(before)
  })
})

describe('pull', () => {
  it('does not overwrite local edits unless forced', async () => {
    const { instance } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await editStep(dir)
    expect(await pullWorkflow(instance, 'wf1', dir)).toMatchObject({ kind: 'local-changes' })
    expect(await text(dir, 'steps/charge.ts')).toBe(EDITED)
    expect(await pullWorkflow(instance, 'wf1', dir, { force: true })).toMatchObject({
      kind: 'pulled',
    })
    expect(await text(dir, 'steps/charge.ts')).not.toBe(EDITED)
  })

  it('keeps a folder whose state.json can’t be read, edits and all, unless forced', async () => {
    const { instance } = fakeInstance()
    await pullWorkflow(instance, 'wf1', dir)
    await editStep(dir)
    await writeFile(join(dir, 'state.json'), '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> theirs\n')
    expect(await pullWorkflow(instance, 'wf1', dir)).toEqual({ kind: 'no-state' })
    expect(await text(dir, 'steps/charge.ts')).toBe(EDITED)
    expect(await pullWorkflow(instance, 'wf1', dir, { force: true })).toMatchObject({
      kind: 'pulled',
    })
  })

  it('takes a project file as the instance holds it now, not as the last version copied it', async () => {
    const { instance, workflows } = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'in the version\n' } }],
    })
    workflows.get('wf1')!.files.set('lib/x.ts', 'written since\n').set('lib/y.ts', 'added since\n')
    await pullWorkflow(instance, 'wf1', dir)
    expect(await text(dir, 'lib/x.ts')).toBe('written since\n')
    expect(await text(dir, 'lib/y.ts')).toBe('added since\n')
  })

  it.each([
    '.git/config',
    '.git/hooks/pre-commit.ts',
    'lib/.hidden/x.ts',
    'node_modules/x/index.ts',
  ])('writes nothing when the instance sends %s', async (path) => {
    const { instance } = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { [path]: 'x' } }],
    })
    await expect(pullWorkflow(instance, 'wf1', dir)).rejects.toThrow(/won’t write/)
    await expect(readFile(join(dir, 'workflow.ts'))).rejects.toThrow()
    await expect(readFile(join(dir, path))).rejects.toThrow()
  })

  it('makes the folder the instance’s copy when forced over a damaged state.json', async () => {
    const { instance, workflows } = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'export const x = 1\n' } }],
    })
    await pullWorkflow(instance, 'wf1', dir)
    workflows.get('wf1')!.files.delete('lib/x.ts')
    await writeFile(join(dir, 'state.json'), '<<<<<<< HEAD\n')
    await pullWorkflow(instance, 'wf1', dir, { force: true })
    // The file deleted on the instance is not left behind to be pushed back.
    await expect(readFile(join(dir, 'lib/x.ts'))).rejects.toThrow()
    expect(await pushWorkflow(instance, dir)).toEqual({ kind: 'nothing-to-push' })
  })

  it.each(['workflow.ts', 'layout.json', 'state.json'])(
    'writes nothing for a workflow with a project file named %s',
    async (name) => {
      const { instance } = fakeInstance({
        workflows: [{ id: 'wf1', name: 'Order paid', files: { [name]: '{}' } }],
      })
      expect(await pullWorkflow(instance, 'wf1', dir)).toEqual({ kind: 'name-taken', path: name })
      await expect(readFile(join(dir, 'workflow.ts'))).rejects.toThrow()
    },
  )

  it('does not write through a linked folder', async () => {
    const { instance } = fakeInstance()
    await mkdir(dir, { recursive: true })
    await symlink(outside, join(dir, 'steps'))
    await expect(pullWorkflow(instance, 'wf1', dir, { force: true })).rejects.toThrow(
      /is a symbolic link/,
    )
    await expect(readFile(join(outside, 'charge.ts'))).rejects.toThrow()
  })
})

describe('fetch', () => {
  it.each([
    ['its graph was saved', (fake: ReturnType<typeof fakeInstance>) => fake.saveElsewhere('wf1')],
    [
      'only a project file changed',
      (fake: ReturnType<typeof fakeInstance>) =>
        fake.workflows.get('wf1')!.files.set('lib/x.ts', 'theirs\n'),
    ],
  ])('says the instance moved on when %s, and changes no file', async (_what, elsewhere) => {
    const fake = fakeInstance({
      workflows: [{ id: 'wf1', name: 'Order paid', files: { 'lib/x.ts': 'export const x = 1\n' } }],
    })
    await pullWorkflow(fake.instance, 'wf1', dir)
    expect(await fetchWorkflow(fake.instance, dir)).toEqual({ behind: false, local: false })
    elsewhere(fake)
    expect(await fetchWorkflow(fake.instance, dir)).toEqual({ behind: true, local: false })
    expect(await text(dir, 'lib/x.ts')).toBe('export const x = 1\n')
  })
})
