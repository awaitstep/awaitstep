import { describe, expect, it } from 'vitest'
import { checkSavedCode, checkSavedDocument } from '@awaitstep/codegen'
import {
  bundledNodeDefinitions,
  toLocalFiles,
  type ArtifactIR,
  type NodeDefinition,
} from '@awaitstep/ir'
import { checkWorkflowFiles } from '../check.js'

/** Two steps and an installed node, as a pull writes them. */
const doc = (): ArtifactIR => ({
  kind: 'workflow',
  irVersion: 4,
  nameStyle: 'lowercase',
  metadata: { name: 'Order paid', version: 1, createdAt: 'a', updatedAt: 'b' },
  nodes: [
    {
      id: 'charge',
      type: 'step',
      name: 'Charge order',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      data: { code: 'export default async function charge_order() {}\n' },
    },
    {
      id: 'tell',
      type: 'slack',
      name: 'Tell Slack',
      position: { x: 0, y: 100 },
      version: '1.0.0',
      data: { action: 'Send Message', channel: '#orders' },
    },
  ],
  edges: [{ id: 'e1', source: 'charge', target: 'tell' }],
  entryNodeId: 'charge',
})

const slack = {
  id: 'slack',
  name: 'Slack',
  version: '1.0.0',
  description: 'Send a message',
  category: 'Utilities',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {
    action: {
      type: 'select',
      label: 'Action',
      required: true,
      options: ['Send Message', 'Get User'],
    },
    channel: { type: 'string', label: 'Channel', required: true },
  },
  outputSchema: {},
  providers: ['cloudflare'],
} as unknown as NodeDefinition

const known = new Map([...bundledNodeDefinitions, slack].map((one) => [one.id, one]))

function check(change: (files: ReturnType<typeof toLocalFiles>) => void, nodes = known) {
  const files = toLocalFiles(doc())
  change(files)
  return checkWorkflowFiles(files, files.sources, nodes)
}

describe('checking a workflow folder without the instance', () => {
  it('finds nothing in a folder as it was pulled', () => {
    expect(check(() => {})).toEqual([])
  })

  it('names the step’s own file when its function has the wrong name, in the save’s words', () => {
    const findings = check((files) => {
      files.sources['steps/charge.ts'] = 'export default async function charge_ordr() {}\n'
    })
    const built = checkSavedDocument({
      ...doc(),
      nodes: doc().nodes.map((node) =>
        node.id === 'charge'
          ? { ...node, data: { code: 'export default async function charge_ordr() {}\n' } }
          : node,
      ),
    })
    const save = built.ok ? checkSavedCode(built.value, built.value) : built
    expect(save.ok).toBe(false)
    expect(findings).toEqual([
      {
        file: 'steps/charge.ts',
        node: 'Charge order',
        nodeId: 'charge',
        message: save.ok ? '' : save.errors[0]!.message,
      },
    ])
  })

  it('names a connection to a node that doesn’t exist', () => {
    const findings = check((files) => {
      files.graph.edges[0]!.to = 'nowhere'
    })
    expect(findings).toContainEqual({
      file: 'workflow.json',
      path: 'edges.e1.target',
      message: 'Edge target "nowhere" does not exist in nodes',
    })
    expect(findings.every((finding) => !finding.warning)).toBe(true)
  })

  it('warns about an input that isn’t one of the node’s options and a required one left empty', () => {
    const findings = check((files) => {
      files.graph.nodes[1]!.inputs = { action: 'Send Mesage', channel: '' }
    })
    expect(findings).toEqual([
      {
        file: 'workflow.json',
        node: 'Tell Slack',
        nodeId: 'tell',
        message: 'Channel is required',
        warning: true,
      },
      {
        file: 'workflow.json',
        node: 'Tell Slack',
        nodeId: 'tell',
        message: 'Action isn’t one of its options',
        warning: true,
      },
    ])
  })

  it('warns about a duration it can’t read, since a push takes it and a deploy doesn’t', () => {
    const waits = {
      ...slack,
      configSchema: {
        ...slack.configSchema,
        wait: { type: 'string', label: 'Wait', validation: { format: 'duration' } },
      },
    } as unknown as NodeDefinition
    const findings = check(
      (files) => {
        files.graph.nodes[1]!.inputs = { action: 'Send Message', channel: '#orders', wait: '5 min' }
      },
      new Map([...known, ['slack', waits]]),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ warning: true, node: 'Tell Slack' })
    expect(findings[0]!.message).toMatch(/^Wait /)
  })

  it.each([
    ['a package.json the instance can’t take', 'package.json', '{"dependencies":3}'],
    ['a file too large to keep', 'lib/big.ts', 'x'.repeat(1024 * 1024 + 1)],
  ])('names %s as an error', (_name, path, text) => {
    const findings = check((files) => {
      files.sources[path] = text
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ file: path })
    expect(findings[0]!.warning).toBeUndefined()
  })

  it.each([
    ['no edges', (graph: Record<string, unknown>) => delete graph['edges']],
    ['a node that is null', (graph: Record<string, unknown>) => (graph['nodes'] = [null])],
  ])('says a graph file with %s isn’t a graph, without failing', (_name, damage) => {
    const findings = check((files) => {
      damage(files.graph as unknown as Record<string, unknown>)
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ file: 'workflow.json' })
  })

  it('names a node that isn’t installed here once, and doesn’t judge its inputs', () => {
    const findings = check(
      (files) => {
        files.graph.nodes[1]!.inputs = { action: 'Send Mesage' }
      },
      new Map(bundledNodeDefinitions.map((one) => [one.id, one])),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ node: 'Tell Slack', warning: true })
    expect(findings[0]!.message).toContain('awaitstep node add slack')
  })

  it('names a step file the graph asks for and the folder lacks', () => {
    const findings = check((files) => {
      delete files.sources['steps/charge.ts']
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ file: 'steps/charge.ts', node: 'Charge order' })
  })
})
