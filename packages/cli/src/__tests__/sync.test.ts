import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArtifactIR } from '@awaitstep/ir'
import type { Instance, PushOutcome } from '../instance.js'
import { fetchWorkflow, pullWorkflow, pushWorkflow } from '../sync.js'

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
  ],
  edges: [],
  entryNodeId: 'charge',
}

/** An instance holding one workflow, counting what reaches it. */
function fakeInstance(answer: (ir: ArtifactIR, base: string) => PushOutcome) {
  const state = { ir, graphHash: 'h1', pulls: 0, pushes: [] as { ir: ArtifactIR; base: string }[] }
  const instance: Instance = {
    reach: async () => ({ level: 'project', places: [] }),
    workspaces: async () => [],
    workflows: async () => [],
    async pull() {
      state.pulls++
      return { name: 'Order paid', ir: state.ir, graphHash: state.graphHash }
    },
    async push(_id, sent, base) {
      state.pushes.push({ ir: sent, base })
      const outcome = answer(sent, base)
      if (outcome.kind === 'saved') Object.assign(state, { ir: sent, graphHash: outcome.graphHash })
      return outcome
    },
  }
  return { instance, state }
}

const saved = (): PushOutcome => ({ kind: 'saved', graphHash: 'h2' })
const edit = (dir: string) =>
  writeFile(join(dir, 'steps/charge.ts'), 'export default async function charge() { return 1 }\n')

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'awaitstep-sync-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('pull and push', () => {
  it('pushes an edited step against the hash it was pulled at, then has nothing left to push', async () => {
    const { instance, state } = fakeInstance(saved)
    await pullWorkflow(instance, 'wf1', dir)
    await edit(dir)
    expect(await pushWorkflow(instance, dir)).toEqual({ kind: 'pushed', graphHash: 'h2' })
    expect(state.pushes[0]?.base).toBe('h1')
    expect(state.pushes[0]?.ir.nodes[0]?.data['code']).toContain('return 1')
    expect(await pushWorkflow(instance, dir)).toEqual({ kind: 'nothing-to-push' })
    expect(state.pushes).toHaveLength(1)
  })

  it('sends nothing when nothing changed', async () => {
    const { instance, state } = fakeInstance(saved)
    await pullWorkflow(instance, 'wf1', dir)
    expect(await pushWorkflow(instance, dir)).toEqual({ kind: 'nothing-to-push' })
    expect(state.pushes).toEqual([])
  })

  it('keeps the edit and the old base when the instance has moved on', async () => {
    const { instance } = fakeInstance(() => ({
      kind: 'moved-on',
      message: 'This workflow changed since it was loaded',
      currentGraphHash: 'h9',
    }))
    await pullWorkflow(instance, 'wf1', dir)
    await edit(dir)
    expect(await pushWorkflow(instance, dir)).toMatchObject({ kind: 'moved-on' })
    expect(await readFile(join(dir, 'steps/charge.ts'), 'utf8')).toContain('return 1')
    expect(JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')).graphHash).toBe('h1')
  })

  it('does not overwrite local edits on a pull unless forced', async () => {
    const { instance } = fakeInstance(saved)
    await pullWorkflow(instance, 'wf1', dir)
    await edit(dir)
    expect(await pullWorkflow(instance, 'wf1', dir)).toMatchObject({
      kind: 'local-changes',
      changes: { changed: ['steps/charge.ts'] },
    })
    expect(await readFile(join(dir, 'steps/charge.ts'), 'utf8')).toContain('return 1')
    expect(await pullWorkflow(instance, 'wf1', dir, { force: true })).toMatchObject({
      kind: 'pulled',
    })
    expect(await readFile(join(dir, 'steps/charge.ts'), 'utf8')).not.toContain('return 1')
  })

  it('sends nothing when a step file is gone, and names the node', async () => {
    const { instance, state } = fakeInstance(saved)
    await pullWorkflow(instance, 'wf1', dir)
    await rm(join(dir, 'steps/charge.ts'))
    expect(await pushWorkflow(instance, dir)).toMatchObject({
      kind: 'invalid-files',
      details: [{ path: 'steps/charge.ts', nodeId: 'charge' }],
    })
    expect(state.pushes).toEqual([])
  })

  it('reports being behind without changing a file', async () => {
    const { instance, state } = fakeInstance(saved)
    await pullWorkflow(instance, 'wf1', dir)
    await edit(dir)
    state.graphHash = 'h5'
    expect(await fetchWorkflow(instance, dir)).toEqual({ behind: true, local: true })
    expect(await readFile(join(dir, 'steps/charge.ts'), 'utf8')).toContain('return 1')
  })
})
