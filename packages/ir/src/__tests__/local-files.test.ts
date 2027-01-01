import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  fromLocalFiles,
  joinLocalGraph,
  localNodePath,
  nameStepFiles,
  splitLocalGraph,
  toLocalFiles,
  type LocalFiles,
} from '../local-files.js'
import type { ArtifactIR } from '../types.js'

const REPO = join(import.meta.dirname, '../../../..')
const EXAMPLE_DIRS = [
  'packages/ir/src/__tests__/fixtures',
  'skills/awaitstep-workflows/references/examples',
  'skills/awaitstep-functions/references/examples',
  'skills/awaitstep-n8n/references/examples',
]

function documents(): [string, ArtifactIR][] {
  return EXAMPLE_DIRS.flatMap((dir) =>
    readdirSync(join(REPO, dir))
      .filter((file) => file.endsWith('.json'))
      .map((file): [string, ArtifactIR] => {
        const parsed = JSON.parse(readFileSync(join(REPO, dir, file), 'utf8')) as {
          ir?: ArtifactIR
        }
        return [`${dir}/${file}`, parsed.ir ?? (parsed as ArtifactIR)]
      })
      // The n8n examples sit beside the n8n exports they were made from.
      .filter(([, ir]) => typeof ir.entryNodeId === 'string'),
  )
}

/** Through JSON, as the files are on disk between the two calls. */
function throughDisk<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const order: ArtifactIR = {
  kind: 'workflow',
  irVersion: 4,
  nameStyle: 'lowercase',
  metadata: {
    name: 'Order paid',
    description: 'Charges an order',
    version: 3,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'charge',
      type: 'step',
      name: 'Charge order',
      position: { x: 10, y: 20 },
      version: '1.0.0',
      data: { code: 'export default async function charge_order() {}\n', retryLimit: 2 },
    },
    {
      id: 'tell',
      type: 'slack',
      name: 'Tell Slack',
      version: '1.1.0',
      data: { action: 'Send Message', channel: 'C1' },
    },
  ],
  edges: [{ id: 'e1', source: 'charge', target: 'tell', label: 'paid', sourceSide: 'right' }],
  entryNodeId: 'charge',
  runtime: {
    provider: 'cloudflare',
    files: [{ path: 'handlers/fetch.ts', source: 'export default () => new Response()\n' }],
  },
}

describe('local files', () => {
  it.each(documents())('%s comes back identical after a split and rebuild', (_name, ir) => {
    const back = fromLocalFiles(throughDisk(toLocalFiles(ir)))
    expect(back).toEqual({ ok: true, value: ir })
  })

  it('keeps code, positions and server counters out of the graph file', () => {
    const { graph, layout, state, sources } = toLocalFiles(order)
    expect(JSON.stringify(graph)).not.toMatch(
      /charge_order|new Response|position|sourceSide|createdAt/,
    )
    expect(graph.nodes[0]).toMatchObject({ code: 'steps/charge.ts', inputs: { retryLimit: 2 } })
    expect(graph.nodes[1]?.inputs).toEqual({ action: 'Send Message', channel: 'C1' })
    expect(graph.runtime?.files).toEqual(['handlers/fetch.ts'])
    expect(Object.keys(sources).sort()).toEqual(['handlers/fetch.ts', 'steps/charge.ts'])
    expect(layout).toEqual({
      nodes: { charge: { x: 10, y: 20 } },
      edges: { e1: { sourceSide: 'right' } },
    })
    expect(state.version).toBe(3)
  })

  it('carries an edit of each file into the rebuilt document', () => {
    const files = throughDisk(toLocalFiles(order))
    files.sources['steps/charge.ts'] = 'export default async function charge_order() { return 1 }\n'
    files.graph.nodes[1]!.inputs!['channel'] = 'C2'
    files.layout.nodes['tell'] = { x: 300, y: 0 }
    const back = fromLocalFiles(files)
    if (!back.ok) throw new Error('expected a document')
    expect(back.value.nodes[0]?.data['code']).toContain('return 1')
    expect(back.value.nodes[1]).toMatchObject({
      data: { channel: 'C2' },
      position: { x: 300, y: 0 },
    })
  })

  it('names the missing file and its node instead of building a document', () => {
    const files = throughDisk(toLocalFiles(order))
    delete files.sources['steps/charge.ts']
    delete files.sources['handlers/fetch.ts']
    expect(fromLocalFiles(files)).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({ file: 'steps/charge.ts', nodeId: 'charge' }),
        expect.objectContaining({ file: 'handlers/fetch.ts' }),
      ],
    })
  })

  it('does not read a node id as a layout entry it never had', () => {
    const files = throughDisk(
      toLocalFiles({
        ...order,
        nodes: [{ ...order.nodes[1]!, id: 'constructor' }],
        edges: [],
        entryNodeId: 'constructor',
      }),
    )
    const back = fromLocalFiles(files)
    if (!back.ok) throw new Error('expected a document')
    expect(back.value.nodes[0]).not.toHaveProperty('position')
  })

  it('keeps both a step’s code and a project file stored at the step’s path', () => {
    const clash: ArtifactIR = {
      ...order,
      runtime: { files: [{ path: 'steps/charge.ts', source: 'export const old = 1\n' }] },
    }
    const files = throughDisk(toLocalFiles(clash))
    expect(files.sources['steps/charge.ts']).toContain('charge_order')
    expect(fromLocalFiles(files)).toEqual({ ok: true, value: clash })
  })

  it('keeps the position and sides of a node and an edge named __proto__', () => {
    const odd: ArtifactIR = {
      ...order,
      nodes: [{ ...order.nodes[0]!, id: '__proto__' }, order.nodes[1]!],
      edges: [{ id: '__proto__', source: '__proto__', target: 'tell', targetSide: 'left' }],
      entryNodeId: '__proto__',
    }
    expect(fromLocalFiles(throughDisk(toLocalFiles(odd)))).toEqual({ ok: true, value: odd })
  })

  it('lets the layout and state files change positions, sides and counters only', () => {
    const files = throughDisk(toLocalFiles(order))
    Object.assign(files.layout.edges['e1']!, { target: 'charge', source: 'tell', label: 'moved' })
    Object.assign(files.layout.nodes['charge']!, { x: 99, name: 'Renamed' })
    Object.assign(files.state, { name: 'Renamed', description: 'Rewritten', version: 7 })
    const back = fromLocalFiles(files)
    if (!back.ok) throw new Error('expected a document')
    expect(back.value.edges[0]).toEqual(order.edges[0])
    expect(back.value.nodes[0]?.position).toEqual({ x: 99, y: 20 })
    expect(back.value.metadata).toMatchObject({
      name: 'Order paid',
      description: 'Charges an order',
      version: 7,
    })
  })
})

describe('a node in a file of its own', () => {
  const graph = toLocalFiles(documents()[0]![1]).graph

  it('gives back the same graph once each node is read from its file', () => {
    const split = splitLocalGraph(graph)
    expect(new Set(split.graph.nodes).size).toBe(graph.nodes.length)
    expect(split.graph.nodes.every((path) => typeof path === 'string')).toBe(true)
    const joined = joinLocalGraph(split.graph, (path) => split.nodes[path])
    expect(joined).toMatchObject({ ok: true, value: { graph } })
  })

  const node = (id: string, name: string, code?: string) =>
    ({
      id,
      name,
      type: 'step',
      version: '1.0.0',
      provider: 'cloudflare',
      ...(code && { code }),
    }) as (typeof graph.nodes)[number]

  it('names each file after its node, apart for two nodes of one name, and by id with no usable name', () => {
    const named = {
      ...graph,
      nodes: [
        node('k1', 'Fetch Órder!'),
        node('k2', 'fetch order'),
        node('k3', '…'),
        node('k4', 'CON'),
      ],
    }
    expect(splitLocalGraph(named).graph.nodes).toEqual([
      'nodes/fetch-order.json',
      'nodes/fetch-order-2.json',
      localNodePath('k3'),
      localNodePath('k4'),
    ])
  })

  it('keeps the file a node already has when the node is renamed, and never gives it to another node', () => {
    const named = { ...graph, nodes: [node('k1', 'Charge'), node('k2', 'Renamed since')] }
    const kept = { k2: 'nodes/charge.json', k1: '../outside.json' }
    expect(splitLocalGraph(named, false, kept).graph.nodes).toEqual([
      'nodes/charge-2.json',
      'nodes/charge.json',
    ])
  })

  it('names a step’s code after its node, keeps the file it has, and leaves another file’s name alone', () => {
    const files = {
      graph: {
        ...graph,
        nodes: [
          node('k1', 'Send mail', 'steps/k1.ts'),
          node('k2', 'Helpers', 'steps/k2.ts'),
          node('k3', 'Old name', 'steps/k3.ts'),
        ],
      },
      layout: { nodes: {}, edges: {} },
      state: {} as LocalFiles['state'],
      sources: {
        'steps/k1.ts': 'one',
        'steps/k2.ts': 'two',
        'steps/k3.ts': 'three',
        'steps/helpers.ts': 'a project file',
      },
    }
    const named = nameStepFiles(files, { k3: 'steps/mine.ts', k1: '../../etc/passwd' })
    expect(named.graph.nodes.map((one) => one.code)).toEqual([
      'steps/send-mail.ts',
      'steps/helpers-2.ts',
      'steps/mine.ts',
    ])
    expect(named.sources).toEqual({
      'steps/helpers.ts': 'a project file',
      'steps/send-mail.ts': 'one',
      'steps/helpers-2.ts': 'two',
      'steps/mine.ts': 'three',
    })
    // The document is the same one: the path is the folder's own matter.
    expect(fromLocalFiles(named)).toEqual(fromLocalFiles(files))
  })

  it('never names a node after a file already in the folder, nor after one that differs only by case', () => {
    const named = { ...graph, nodes: [node('k1', 'Send email'), node('k2', 'Foo')] }
    const kept = { k9: 'nodes/unused.json' }
    expect(
      splitLocalGraph(named, false, kept, ['nodes/send-email.json', 'nodes/FOO.json']).graph.nodes,
    ).toEqual(['nodes/send-email-2.json', 'nodes/foo-2.json'])
    expect(
      splitLocalGraph({ ...graph, nodes: [node('k1', 'Foo'), node('k2', 'Old')] }, false, {
        k2: 'nodes/FOO.json',
      }).graph.nodes,
    ).toEqual(['nodes/foo-2.json', 'nodes/FOO.json'])
  })

  it('keeps the id’s name for a step another file imports, and tells a step from a project file by more than case', () => {
    const files = {
      graph: {
        ...graph,
        nodes: [
          node('k1', 'First', 'steps/k1.ts'),
          node('k2', 'Second', 'steps/k2.ts'),
          node('k3', 'Helpers', 'steps/k3.ts'),
        ],
      },
      layout: { nodes: {}, edges: {} },
      state: {} as LocalFiles['state'],
      sources: {
        'steps/k1.ts': 'export const one = 1',
        'steps/k2.ts': "import { one } from './k1.js'",
        'steps/k3.ts': 'three',
        'steps/Helpers.ts': 'a project file',
      },
    }
    // Named `first`, the import above would name a file the place it runs doesn’t have.
    expect(
      nameStepFiles(files, { k1: 'steps/first.ts' }).graph.nodes.map((one) => one.code),
    ).toEqual(['steps/k1.ts', 'steps/second.ts', 'steps/helpers-2.ts'])
  })

  it('keeps two nodes with one id in the graph file, so neither is lost', () => {
    const twice = { ...graph, nodes: [graph.nodes[0]!, graph.nodes[0]!] }
    expect(splitLocalGraph(twice)).toEqual({ graph: twice, nodes: {} })
  })

  it.each(['nodes/../workflow.json', '../nodes/a.json', 'nodes/deep/a.json', 'steps/a.ts'])(
    'reads no node from %s',
    (path) => {
      const read = () => graph.nodes[0]
      expect(joinLocalGraph({ ...graph, nodes: [path] }, read).ok).toBe(false)
    },
  )
})
