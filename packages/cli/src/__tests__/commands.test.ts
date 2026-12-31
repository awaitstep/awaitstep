import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArtifactIR } from '@awaitstep/ir'
import { fetchAll, pullAll, pushAll, statusAll } from '../commands.js'
import type { Instance, WorkflowRow } from '../instance.js'

const doc = (name: string): ArtifactIR => ({
  kind: 'workflow',
  irVersion: 4,
  metadata: { name, version: 1, createdAt: 'a', updatedAt: 'b' },
  nodes: [
    {
      id: 'charge',
      type: 'step',
      name: 'Charge',
      version: '1.0.0',
      data: { code: 'export default async function charge() {}\n' },
    },
  ],
  edges: [],
  entryNodeId: 'charge',
})

/** An instance with one project, two workspaces and three workflows. */
function fakeInstance() {
  const rows: WorkflowRow[] = [
    { id: 'wf-a', name: 'Order paid', kind: 'workflow', workspaceId: 'w1', updatedAt: '' },
    { id: 'wf-b', name: 'Report', kind: 'workflow', workspaceId: 'w1', updatedAt: '' },
    { id: 'wf-c', name: 'Report', kind: 'workflow', workspaceId: 'w2', updatedAt: '' },
  ]
  const hashes = new Map(rows.map((row) => [row.id, 'h1']))
  const calls = { reach: 0, pushes: [] as string[] }
  const instance: Instance = {
    async reach() {
      calls.reach++
      return {
        level: 'project',
        places: [
          {
            kind: 'organization',
            id: 'o1',
            name: 'Acme',
            slug: 'acme',
            projectId: null,
            projectSlug: null,
          },
          {
            kind: 'project',
            id: 'p1',
            name: 'Billing',
            slug: 'billing',
            projectId: 'p1',
            projectSlug: 'billing',
          },
        ],
      }
    },
    workspaces: async () => [
      { id: 'w1', name: 'Default', slug: 'default' },
      { id: 'w2', name: 'EU', slug: 'eu' },
    ],
    workflows: async (_project, workspaceId) =>
      rows.filter((row) => row.workspaceId === workspaceId),
    pull: async (id) => ({
      name: rows.find((row) => row.id === id)!.name,
      ir: doc(rows.find((row) => row.id === id)!.name),
      graphHash: hashes.get(id)!,
    }),
    async push(id) {
      calls.pushes.push(id)
      hashes.set(id, 'h2')
      return { kind: 'saved', graphHash: 'h2' }
    },
  }
  return { instance, rows, hashes, calls }
}

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'awaitstep-commands-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const paths = (lines: { dir: string }[]) => lines.map((line) => relative(root, line.dir)).sort()

describe('commands', () => {
  it('pulls every workflow into organization/project/workspace/workflow', async () => {
    const { instance } = fakeInstance()
    expect(paths(await pullAll(instance, root))).toEqual([
      join('acme', 'billing', 'default', 'order-paid'),
      join('acme', 'billing', 'default', 'report'),
      join('acme', 'billing', 'eu', 'report'),
    ])
  })

  it('keeps a workflow in its folder when it is renamed on the instance', async () => {
    const { instance, rows } = fakeInstance()
    await pullAll(instance, root)
    rows[0]!.name = 'Order settled'
    expect(paths(await pullAll(instance, root))).toContain(
      join('acme', 'billing', 'default', 'order-paid'),
    )
  })

  it('shows and pushes only the workflow that was edited, and status asks the instance nothing', async () => {
    const { instance, calls } = fakeInstance()
    await pullAll(instance, root)
    const edited = join(root, 'acme', 'billing', 'eu', 'report')
    await writeFile(
      join(edited, 'steps', 'charge.ts'),
      'export default async function charge() { return 1 }\n',
    )
    const before = calls.reach
    expect(await statusAll(root)).toEqual([
      { dir: edited, changed: ['steps/charge.ts'], added: [], removed: [] },
    ])
    expect(calls.reach).toBe(before)
    expect(await pushAll(instance, root)).toEqual([{ dir: edited, outcome: 'pushed' }])
    expect(calls.pushes).toEqual(['wf-c'])
    expect(await statusAll(root)).toEqual([])
  })

  it('says which workflows the instance has moved on from', async () => {
    const { instance, hashes } = fakeInstance()
    await pullAll(instance, root)
    hashes.set('wf-b', 'h7')
    const behind = (await fetchAll(instance, root)).filter((line) => line.behind)
    expect(paths(behind)).toEqual([join('acme', 'billing', 'default', 'report')])
  })
})
