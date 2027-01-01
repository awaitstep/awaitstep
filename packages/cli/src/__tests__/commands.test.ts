import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fetchAll, newWorkflow, pullAll, pushAll, statusAll } from '../commands.js'
import type { ReachPlace } from '../instance.js'
import { fakeInstance } from './fake-instance.js'

/** One project, two workspaces and three workflows, two of them with the same name. */
const threeWorkflows = () =>
  fakeInstance({
    workspaces: [
      { id: 'w1', name: 'Default', slug: 'default' },
      { id: 'w2', name: 'EU', slug: 'eu' },
    ],
    workflows: [
      { id: 'wf-a', name: 'Order paid' },
      { id: 'wf-b', name: 'Report' },
      { id: 'wf-c', name: 'Report', workspaceId: 'w2' },
    ],
  })

let root: string
let outside: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'awaitstep-commands-'))
  outside = await mkdtemp(join(tmpdir(), 'awaitstep-outside-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

const paths = (lines: { dir: string }[]) => lines.map((line) => relative(root, line.dir)).sort()
const EDITED = 'export default async function charge() { return 1 }\n'

describe('a workflow started here', () => {
  const given = { kind: 'workflow' as const, now: '2027-01-01T00:00:00.000Z' }

  it('goes in the workspace folder named, the one the command was typed in, or the only one', async () => {
    const { instance } = threeWorkflows()
    expect(await newWorkflow(root, { ...given, name: 'First', from: root })).toEqual({
      kind: 'which-workspace',
      folders: [],
    })
    await pullAll(instance, root)
    const eu = join(root, 'acme/billing/eu')
    expect(await newWorkflow(root, { ...given, name: 'First', from: root })).toEqual({
      kind: 'which-workspace',
      folders: [join(root, 'acme/billing/default'), eu],
    })
    expect(
      await newWorkflow(root, { ...given, name: 'In EU', from: join(eu, 'report/steps') }),
    ).toEqual({ kind: 'started', dir: join(eu, 'in-eu') })
    expect(await newWorkflow(root, { ...given, name: 'Named', folder: eu, from: root })).toEqual({
      kind: 'started',
      dir: join(eu, 'named'),
    })
    for (const folder of [root, join(root, 'acme'), join(eu, 'deeper'), outside]) {
      expect(await newWorkflow(root, { ...given, name: 'X', folder, from: root })).toEqual({
        kind: 'not-a-workspace',
        folder,
      })
    }
    expect(await newWorkflow(root, { ...given, name: 'Report', folder: eu, from: root })).toEqual({
      kind: 'in-use',
      dir: join(eu, 'report'),
    })
  })

  it('is created by a push in the workspace its folder is in, and shows as new until then', async () => {
    const { instance, workflows, calls } = threeWorkflows()
    await pullAll(instance, root)
    const eu = join(root, 'acme/billing/eu')
    await newWorkflow(root, { ...given, name: 'Refunds', folder: eu, from: root })
    expect(await statusAll(root)).toMatchObject([{ dir: join(eu, 'refunds'), started: true }])
    expect(await fetchAll(instance, root)).toHaveLength(4)

    expect(await pushAll(instance, root)).toMatchObject([
      { dir: join(eu, 'refunds'), outcome: 'pushed', created: true },
    ])
    expect(calls).toContain('create p1 w2 workflow Refunds')
    expect([...workflows.values()].map((workflow) => workflow.row.name)).toContain('Refunds')
    expect(await statusAll(root)).toEqual([])
  })

  it('keeps its folder when a pull brings a workflow of the same name', async () => {
    const { instance } = fakeInstance({ workflows: [{ id: 'wf-a', name: 'Order paid' }] })
    const workspace = join(root, 'acme/billing/default')
    await newWorkflow(root, { ...given, name: 'Order paid', folder: workspace, from: root })
    const mine = await readFile(join(workspace, 'order-paid/workflow.ts'), 'utf8')

    expect(paths((await pullAll(instance, root, { force: true })).lines)).toEqual([
      'acme/billing/default/order-paid-wfa',
    ])
    expect(await readFile(join(workspace, 'order-paid/workflow.ts'), 'utf8')).toBe(mine)
  })

  it('is refused by a push, and nothing is created, when its folder is no workspace the sign-in reaches', async () => {
    const { instance, calls } = threeWorkflows()
    const elsewhere = join(root, 'acme/billing/nowhere')
    await newWorkflow(root, { ...given, name: 'Lost', folder: elsewhere, from: root })
    expect(await pushAll(instance, root)).toMatchObject([
      { dir: join(elsewhere, 'lost'), outcome: 'refused' },
    ])
    expect(calls.some((call) => call.startsWith('create'))).toBe(false)
  })
})

describe('commands', () => {
  it('pulls every workflow into organization/project/workspace/workflow', async () => {
    const { instance } = threeWorkflows()
    expect(paths((await pullAll(instance, root)).lines)).toEqual([
      join('acme', 'billing', 'default', 'order-paid'),
      join('acme', 'billing', 'default', 'report'),
      join('acme', 'billing', 'eu', 'report'),
    ])
  })

  it('keeps a workflow in its folder when it is renamed on the instance', async () => {
    const { instance, workflows } = threeWorkflows()
    await pullAll(instance, root)
    workflows.get('wf-a')!.row.name = 'Order settled'
    expect(paths((await pullAll(instance, root)).lines)).toContain(
      join('acme', 'billing', 'default', 'order-paid'),
    )
  })

  it('shows and pushes only the workflow that was edited, and status asks the instance nothing', async () => {
    const { instance, calls } = threeWorkflows()
    await pullAll(instance, root)
    const edited = join(root, 'acme', 'billing', 'eu', 'report')
    await writeFile(join(edited, 'steps', 'charge.ts'), EDITED)
    const before = calls.length
    expect(await statusAll(root)).toEqual([
      { dir: edited, changed: ['steps/charge.ts'], added: [], removed: [], ignored: [] },
    ])
    expect(calls).toHaveLength(before)
    expect(await pushAll(instance, root)).toEqual([{ dir: edited, outcome: 'pushed' }])
    expect(calls.filter((call) => call.startsWith('save'))).toEqual(['save wf-c'])
    expect(await statusAll(root)).toEqual([])
  })

  it('names a file that is never sent, but not hidden files or node_modules', async () => {
    const { instance } = threeWorkflows()
    await pullAll(instance, root)
    const dir = join(root, 'acme', 'billing', 'eu', 'report')
    await mkdir(join(dir, 'node_modules', 'x'), { recursive: true })
    await writeFile(join(dir, 'node_modules', 'x', 'index.js'), '')
    await writeFile(join(dir, '.DS_Store'), '')
    await writeFile(join(dir, 'logo.png'), 'png')
    expect(await statusAll(root)).toEqual([
      { dir, changed: [], added: [], removed: [], ignored: ['logo.png'] },
    ])
    expect(await pushAll(instance, root)).toEqual([])
  })

  it('says which workflows the instance has moved on from, past one deleted there', async () => {
    const { instance, workflows, saveElsewhere } = threeWorkflows()
    await pullAll(instance, root)
    saveElsewhere('wf-b')
    workflows.delete('wf-a')
    const lines = await fetchAll(instance, root)
    expect(paths(lines.filter((line) => line.behind))).toEqual([
      join('acme', 'billing', 'default', 'report'),
    ])
    expect(lines.find((line) => line.problem)).toMatchObject({
      dir: join(root, 'acme', 'billing', 'default', 'order-paid'),
      problem: 'Not found',
    })
  })

  it('never writes outside the project, whatever slugs the instance sends', async () => {
    const place = (kind: ReachPlace['kind'], slug: string): ReachPlace => ({
      kind,
      id: kind,
      name: kind,
      slug,
      projectId: kind === 'project' ? kind : null,
      projectSlug: null,
    })
    const { instance } = fakeInstance({
      places: [place('organization', '../../../escaped'), place('project', '..')],
      workspaces: [{ id: 'w1', name: 'Default', slug: '/etc' }],
    })
    const { lines } = await pullAll(instance, root)
    expect(paths(lines)).toEqual([join('escaped', 'workflow', 'etc', 'order-paid')])
    await expect(readFile(join(root, '..', 'escaped'))).rejects.toThrow()
  })

  it('tells one folder’s failure and carries on with the others', async () => {
    const { instance } = threeWorkflows()
    await pullAll(instance, root)
    const linked = join(root, 'acme', 'billing', 'default', 'report')
    await rm(join(linked, 'steps'), { recursive: true })
    await symlink(outside, join(linked, 'steps'))
    await writeFile(join(root, 'acme', 'billing', 'eu', 'report', 'steps', 'charge.ts'), EDITED)
    const lines = await pushAll(instance, root)
    expect(lines.map((line) => line.outcome).sort()).toEqual(['failed', 'pushed'])
    expect(lines.find((line) => line.outcome === 'failed')?.message).toMatch(/is a symbolic link/)
  })

  it('says so when the sign-in reaches no project or workspace', async () => {
    const { instance } = fakeInstance({
      places: [
        {
          kind: 'organization',
          id: 'o1',
          name: 'Acme',
          slug: 'acme',
          projectId: null,
          projectSlug: null,
        },
      ],
    })
    expect(await pullAll(instance, root)).toEqual({ lines: [], nowhere: true })
  })
})
