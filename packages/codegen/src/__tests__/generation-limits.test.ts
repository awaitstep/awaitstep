import { describe, expect, it } from 'vitest'
import {
  MAX_GRAPH_NODES,
  type Edge,
  type ScriptIR,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { GenerateInputError } from '../errors.js'
import {
  MAX_CONTAINER_NESTING,
  MAX_REPEATED_NODES,
  generationLimitProblems,
} from '../generation-limits.js'
import { generatedCodeProblems } from '../generated-code-problems.js'
import { generateUniversalFunction, generateUniversalWorkflow } from '../graph/universal.js'

const node = (id: string, type: string, data: Record<string, unknown> = {}): WorkflowNode => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  version: '1.0.0',
  data,
})
const ifElse = (id: string) =>
  node(id, 'branch', {
    branches: [
      { label: 'x', condition: 'ok' },
      { label: 'else', condition: '' },
    ],
  })
const workflow = (nodes: WorkflowNode[], edges: Edge[]): WorkflowIR => ({
  metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
  nodes,
  edges,
  entryNodeId: nodes[0]!.id,
})

/** `levels` branches, each inside the one before, with a step in the innermost. */
function nested(levels: number): WorkflowIR {
  const branches = Array.from({ length: levels }, (_, i) => ifElse(`b${i}`))
  return workflow(
    [...branches, node('s', 'step', { code: 'return 1' })],
    [...branches.slice(1), { id: 's' }].map((child, i) => ({
      id: `e${i}`,
      source: `b${i}`,
      target: child.id,
      label: 'x',
    })),
  )
}

/** `count` if/else branches in a row, both paths of each rejoining at the next. */
function rejoining(count: number): WorkflowIR {
  const nodes: WorkflowNode[] = []
  const edges: Edge[] = []
  for (let i = 0; i < count; i++) {
    nodes.push(ifElse(`b${i}`), node(`y${i}`, 'step', { code: 'return 1' }))
    nodes.push(node(`n${i}`, 'step', { code: 'return 2' }))
    const next = i + 1 < count ? `b${i + 1}` : 'end'
    edges.push(
      { id: `ey${i}`, source: `b${i}`, target: `y${i}`, label: 'x' },
      { id: `en${i}`, source: `b${i}`, target: `n${i}`, label: 'else' },
      { id: `jy${i}`, source: `y${i}`, target: next },
      { id: `jn${i}`, source: `n${i}`, target: next },
    )
  }
  nodes.push(node('end', 'step', { code: 'return 3' }))
  return workflow(nodes, edges)
}

/** `count` if/else branches in a row: one path through a step, the other straight into the next. */
function rejoiningStraightIn(count: number): WorkflowIR {
  const nodes: WorkflowNode[] = []
  const edges: Edge[] = []
  for (let i = 0; i < count; i++) {
    nodes.push(ifElse(`b${i}`), node(`y${i}`, 'step', { code: 'return 1' }))
    const next = i + 1 < count ? `b${i + 1}` : 'end'
    edges.push(
      { id: `ey${i}`, source: `b${i}`, target: `y${i}`, label: 'x' },
      { id: `en${i}`, source: `b${i}`, target: next, label: 'else' },
      { id: `jy${i}`, source: `y${i}`, target: next },
    )
  }
  nodes.push(node('end', 'step', { code: 'return 3' }))
  return workflow(nodes, edges)
}

/** `count` waits in a row whose two selectors both name the next one. */
function waitsBothWays(count: number): WorkflowIR {
  return workflow(
    Array.from({ length: count }, (_, i) =>
      node(`w${i}`, 'wait_for_event', {
        eventType: 'e',
        ...(i + 1 < count && { onEventNode: `w${i + 1}`, onTimeoutNode: `w${i + 1}` }),
      }),
    ),
    [],
  )
}

const asScript = (ir: WorkflowIR): ScriptIR => ({ ...ir, kind: 'script' }) as ScriptIR

/** `count` steps in a row. */
function chain(count: number): WorkflowIR {
  const steps = Array.from({ length: count }, (_, i) => node(`s${i}`, 'step', { code: 'return 1' }))
  return workflow(
    steps,
    steps.slice(1).map((step, i) => ({ id: `e${i}`, source: `s${i}`, target: step.id })),
  )
}

describe('generation limits', () => {
  it(`generates a workflow of ${MAX_GRAPH_NODES} nodes`, () => {
    const ir = chain(MAX_GRAPH_NODES)
    expect(generationLimitProblems(ir)).toEqual([])
    expect(generateUniversalWorkflow(ir)).toContain(`$s${MAX_GRAPH_NODES - 1}(stepArgs`)
  })

  it('refuses one node more, alone and before walking the graph', () => {
    const ir = chain(MAX_GRAPH_NODES + 1)
    expect(generationLimitProblems(ir)).toEqual([
      {
        path: 'nodes',
        message: `A workflow can have at most ${MAX_GRAPH_NODES} nodes; this one has ${MAX_GRAPH_NODES + 1}. Move part of it into a sub-workflow.`,
      },
    ])
    expect(() => generateUniversalWorkflow(ir)).toThrow(GenerateInputError)
    expect(() => generateUniversalFunction(asScript(ir))).toThrow('A function can have at most')
  })

  it(`accepts and generates ${MAX_CONTAINER_NESTING} containers nested in each other`, () => {
    const ir = nested(MAX_CONTAINER_NESTING)
    expect(generationLimitProblems(ir)).toEqual([])
    expect(generateUniversalWorkflow(ir)).toContain('if (ok)')
  })

  it('refuses one level more, on the container that opens it', () => {
    const ir = nested(MAX_CONTAINER_NESTING + 1)
    const last = `b${MAX_CONTAINER_NESTING}`
    expect(generationLimitProblems(ir)).toEqual([
      {
        path: `nodes.${last}`,
        nodeId: last,
        message: `"${last}" sits inside ${MAX_CONTAINER_NESTING} other containers, the most there can be. Flatten them, or move the inner part into a sub-workflow.`,
      },
    ])
    expect(() => generateUniversalWorkflow(ir)).toThrow(GenerateInputError)
  })

  it('is all a save reports for a graph past them, whatever else is wrong with it', () => {
    // The innermost step also takes a name the generated code uses: on its
    // own a problem, but one found by walking the graph as the generator would.
    const taken = (levels: number): WorkflowIR => {
      const ir = nested(levels)
      return {
        ...ir,
        nodes: ir.nodes.map((n) =>
          n.id === 's' ? { ...n, data: { inline: true, code: 'const flow = 1' } } : n,
        ),
      }
    }
    expect(generatedCodeProblems(taken(MAX_CONTAINER_NESTING)).map((p) => p.nodeId)).toEqual(['s'])
    expect(generatedCodeProblems(taken(MAX_CONTAINER_NESTING + 1))).toEqual(
      generationLimitProblems(taken(MAX_CONTAINER_NESTING + 1)),
    )
  })

  it.each([
    ['a workflow', (ir: WorkflowIR) => generateUniversalWorkflow(ir)],
    ['a Function', (ir: WorkflowIR) => generateUniversalFunction(asScript(ir))],
  ])('refuses the deepest nesting the node ceiling allows in %s, by its depth', (_, generate) => {
    const ir = nested(MAX_GRAPH_NODES - 1)
    expect(generationLimitProblems(ir)).toMatchObject([{ nodeId: `b${MAX_CONTAINER_NESTING}` }])
    expect(() => generate(ir)).toThrow(GenerateInputError)
  })

  it("counts a wait's path set by its selector alone as a level", () => {
    const waits = (levels: number) =>
      workflow(
        Array.from({ length: levels }, (_, i) =>
          node(`w${i}`, 'wait_for_event', {
            eventType: 'e',
            ...(i + 1 < levels && { onEventNode: `w${i + 1}` }),
          }),
        ),
        [],
      )
    expect(generationLimitProblems(waits(MAX_CONTAINER_NESTING + 1))).toMatchObject([
      { nodeId: `w${MAX_CONTAINER_NESTING}` },
    ])
    expect(() => generateUniversalWorkflow(waits(MAX_GRAPH_NODES))).toThrow('other containers')
  })

  it('generates a few branches rejoining in a row, repeating what follows in each path', () => {
    const ir = rejoining(3)
    expect(generationLimitProblems(ir)).toEqual([])
    expect(generateUniversalWorkflow(ir).match(/\$end\(stepArgs/g)).toHaveLength(8)
  })

  it('generates the most rejoins in a row that stay within the copies ceiling', () => {
    const ir = rejoining(8)
    expect(generationLimitProblems(ir)).toEqual([])
    expect(generateUniversalWorkflow(ir)).toContain('$end(stepArgs')
  })

  // 18 in a row once turned a 13 KB save into 270 MB of code and over three minutes.
  it.each([
    ['both paths go through a node first', rejoining(18), 'b17'],
    ['a path leads straight into the merge', rejoiningStraightIn(18), 'b17'],
    ["a wait's two selectors name one node", waitsBothWays(18), 'w16'],
  ])(
    'refuses rejoins that would repeat too much when %s, before generating any of it',
    (_, ir, on) => {
      expect(generationLimitProblems(ir)).toMatchObject([
        { nodeId: on, message: expect.stringContaining(`(at most ${MAX_REPEATED_NODES})`) },
      ])
      expect(() => generateUniversalWorkflow(ir)).toThrow('extra copies')
      expect(() => generateUniversalFunction(asScript(ir))).toThrow('extra copies')
    },
  )
})
