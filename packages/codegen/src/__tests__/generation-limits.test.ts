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
  GENERATES_TOO_MUCH,
  MAX_CONTAINER_NESTING,
  MAX_INLINE_NAMES,
  MAX_INLINE_STEP_NAMES,
  generationLimitProblems,
} from '../generation-limits.js'
import { generatedCodeProblems } from '../generated-code-problems.js'
import { normalizeStepModules } from '../step-module.js'
import {
  generateUniversalFunction,
  generateUniversalWorkflow,
  generateUniversalWorkflowBundle,
} from '../graph/universal.js'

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
      { label: 'x', condition: 'event.payload.ok' },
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
    expect(generateUniversalWorkflow(ir)).toContain('if (event.payload.ok)')
  })

  it('refuses one level more, on the container that opens it', () => {
    const ir = nested(MAX_CONTAINER_NESTING + 1)
    const last = `b${MAX_CONTAINER_NESTING}`
    expect(generationLimitProblems(ir)).toEqual([
      {
        path: `nodes.${last}`,
        nodeId: last,
        message: `"${last}" sits inside ${MAX_CONTAINER_NESTING} other containers (each place paths rejoin before it counts as one), the most there can be. Flatten them, or move the inner part into a sub-workflow.`,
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

  it('generates a few branches rejoining in a row, writing what follows each join once', () => {
    const ir = rejoining(3)
    expect(generationLimitProblems(ir)).toEqual([])
    expect(generateUniversalWorkflow(ir).match(/\$end\(stepArgs/g)).toHaveLength(1)
  })

  // 18 in a row once turned a 13 KB save into 270 MB of code and over three minutes: what follows
  // each meeting point was copied into every path. It is written once now, so they are allowed.
  it.each([
    ['both paths go through a node first', rejoining(18)],
    ['a path leads straight into the merge', rejoiningStraightIn(18)],
    ["a wait's two selectors name one node", waitsBothWays(18)],
  ])('generates many rejoins in a row once each when %s', (_, ir) => {
    expect(generationLimitProblems(ir)).toEqual([])
    for (const code of [generateUniversalWorkflow(ir), generateUniversalFunction(asScript(ir))]) {
      expect(code.length).toBeLessThan(50_000)
      expect(code.split('$$join_').length - 1).toBeGreaterThan(17)
    }
  })

  it('writes calls that grow with what each path binds, not with paths × names', () => {
    // One path of 60 declares 400 names the shared node reads; the other 59 have none of them.
    const names = Array.from({ length: 400 }, (_, i) => `v${i}`)
    const arms = Array.from({ length: 60 }, (_, i) => `a${i}`)
    const ir = workflow(
      [
        node('gate', 'branch', {
          branches: arms.map((arm, i) => ({ label: arm, condition: i === 59 ? '' : `x${i}` })),
        }),
        ...arms.map((arm, i) =>
          node(arm, 'step', { code: i === 0 ? `var ${names.join(', ')}` : '0', inline: true }),
        ),
        node('j', 'step', { code: `void [${names.join(', ')}]`, inline: true }),
      ],
      [
        ...arms.map((arm) => ({ id: `in-${arm}`, source: 'gate', target: arm, label: arm })),
        ...arms.map((arm) => ({ id: `out-${arm}`, source: arm, target: 'j' })),
      ],
    )
    expect(generationLimitProblems(ir)).toEqual([])
    // Each name is written a handful of times (declared, passed by one path, received, read).
    expect(generateUniversalWorkflow(ir).length).toBeLessThan(25_000)
  })

  describe('names inline steps declare', () => {
    const inline = (id: string, from: number, count: number) =>
      node(id, 'step', {
        inline: true,
        code: `var ${Array.from({ length: count }, (_, i) => `v${from + i}`).join(', ')}`,
      })
    const inARow = (steps: WorkflowNode[]) =>
      workflow(
        steps,
        steps.slice(1).map((step, i) => ({ id: `e${i}`, source: steps[i]!.id, target: step.id })),
      )

    it(`accepts ${MAX_INLINE_STEP_NAMES} names in one inline step, and refuses one more on that step`, () => {
      expect(generationLimitProblems(inARow([inline('s', 0, MAX_INLINE_STEP_NAMES)]))).toEqual([])
      const over = inARow([inline('s', 0, MAX_INLINE_STEP_NAMES + 1)])
      expect(generationLimitProblems(over)).toEqual([
        {
          path: 'nodes.s.data.code',
          nodeId: 's',
          message: `Inline step "s" declares ${MAX_INLINE_STEP_NAMES + 1} names at its top level, more than the ${MAX_INLINE_STEP_NAMES} an inline step may. Turn off “Run inline” to make it a step of its own, whose names stay its own.`,
        },
      ])
      expect(() => generateUniversalWorkflow(over)).toThrow(GenerateInputError)
    })

    it(`accepts ${MAX_INLINE_NAMES} names across a workflow's inline steps, and refuses one more`, () => {
      const steps = (extra: number) =>
        Array.from({ length: MAX_INLINE_NAMES / MAX_INLINE_STEP_NAMES }, (_, i) =>
          inline(`s${i}`, i * MAX_INLINE_STEP_NAMES, MAX_INLINE_STEP_NAMES),
        ).concat(extra ? [inline('last', MAX_INLINE_NAMES, extra)] : [])
      expect(generationLimitProblems(inARow(steps(0)))).toEqual([])
      expect(generationLimitProblems(inARow(steps(1)))).toEqual([
        {
          path: '',
          message: `This workflow's inline steps declare ${MAX_INLINE_NAMES + 1} names at their top level, more than the ${MAX_INLINE_NAMES} a workflow may. Turn off “Run inline” on the largest, to make them steps of their own.`,
        },
      ])
    })

    it('refuses a graph built to make generation slow in a fraction of the time generating it takes', () => {
      // One inline step declaring 140,000 names, then nearly 300 nodes that could read them all.
      const names = Array.from({ length: 140_000 }, (_, i) => `q${i.toString(36)}`)
      const ir = inARow([
        node('s0', 'step', { inline: true, code: `var ${names.join(',')}` }),
        ...Array.from({ length: 290 }, (_, i) =>
          node(`n${i}`, 'step', { inline: true, code: '0' }),
        ),
      ])
      const began = performance.now()
      expect(generatedCodeProblems(ir).map((problem) => problem.nodeId)).toEqual(['s0'])
      expect(performance.now() - began).toBeLessThan(3_000)
    })
    it('leaves a graph past them as it is when wrapping step bodies into modules, without the slow walk', () => {
      // Each body (statements, not a module) is wrapped with every name it could read: the
      // nodes × names work a save would run before judging the limits.
      const names = Array.from({ length: 140_000 }, (_, i) => `q${i.toString(36)}`)
      const ir = inARow([
        node('s0', 'step', { inline: true, code: `var ${names.join(',')}` }),
        ...Array.from({ length: 100 }, (_, i) => node(`n${i}`, 'step', { code: `return q${i}` })),
      ])
      const began = performance.now()
      expect(normalizeStepModules(ir)).toBe(ir)
      expect(performance.now() - began).toBeLessThan(3_000)
    })
  })

  it('generates a Function with a large body and many nodes in one pass over the body', () => {
    // 300 KB of short lines inside 12 levels, which a save takes, and 250 more nodes: each node's
    // binding was once settled by scanning the whole body again.
    const levels = 12
    const ir = nested(levels)
    ir.nodes[levels] = node('s', 'step', { inline: true, code: 'x;\n'.repeat(100_000) })
    const tail = Array.from({ length: 250 }, (_, i) =>
      node(`t${i}`, 'step', { code: `return ${i}` }),
    )
    ir.nodes.push(...tail)
    ir.edges.push(
      { id: 'to-tail', source: 'b0', target: 't0', label: 'else' },
      ...tail.slice(1).map((step, i) => ({ id: `t-${i}`, source: tail[i]!.id, target: step.id })),
    )
    const began = performance.now()
    const code = generateUniversalFunction(asScript(ir))
    // About 0.3 s on a laptop; a shared CI runner takes several times that.
    expect(performance.now() - began).toBeLessThan(10_000)
    expect(code).toContain('await flow.step("t249 (t249)"')
  }, 15_000)

  it('stops generating code that would pass the size it may, however deep it is nested', () => {
    // 300 KB of short lines, which a save takes, inside 40 levels: each level writes them again,
    // further indented, so the code passes 5 MB a few levels up.
    const levels = 40
    const ir = nested(levels)
    ir.nodes[levels] = node('s', 'step', { inline: true, code: 'x;\n'.repeat(100_000) })
    const began = performance.now()
    expect(() => generateUniversalWorkflow(ir)).toThrow(GENERATES_TOO_MUCH)
    // About 0.3 s on a laptop; a shared CI runner takes several times that.
    expect(performance.now() - began).toBeLessThan(10_000)
  }, 15_000)

  it('reads whether shared nodes always leave from the graph, not their code at every join', () => {
    // 24 rejoins in a row, then an inline step of a megabyte of brackets that mentions `return`:
    // each join's code holds every join after it.
    const nodes: WorkflowNode[] = []
    const edges: Edge[] = []
    for (let i = 0; i < 24; i++) {
      nodes.push(ifElse(`b${i}`), node(`x${i}`, 'step', { inline: true, code: `log(${i})` }))
      nodes.push(node(`j${i}`, 'step', { inline: true, code: `log(${i})` }))
      if (i > 0) edges.push({ id: `in${i}`, source: `j${i - 1}`, target: `b${i}` })
      edges.push(
        { id: `x${i}`, source: `b${i}`, target: `x${i}`, label: 'x' },
        { id: `j${i}`, source: `b${i}`, target: `j${i}`, label: 'else' },
        { id: `xj${i}`, source: `x${i}`, target: `j${i}` },
      )
    }
    nodes.push(node('big', 'step', { inline: true, code: `const z = [${'{},'.repeat(333_000)}] // return\nlog(z)` })) // prettier-ignore
    edges.push({ id: 'last', source: 'j23', target: 'big' })
    const began = performance.now()
    expect(() => generateUniversalWorkflow(workflow(nodes, edges))).toThrow(GENERATES_TOO_MUCH)
    // About 0.5 s on a laptop; a shared CI runner takes several times that.
    expect(performance.now() - began).toBeLessThan(10_000)
  }, 15_000)

  describe('template nodes', () => {
    const templateOf = (body: string) => ({
      templateResolver: {
        getTemplate: () =>
          `export default async function (ctx) {\n${body}\n  return ctx.config.text\n}`,
      },
    })
    const templateNodes = (count: number, data: Record<string, unknown>) =>
      Array.from({ length: count }, (_, i) => node(`t${i}`, 'my_node', data))

    it('reads which names a node’s fields use in one pass over its fields, not one per name', () => {
      // 10 inline steps × 500 names spelt in a and b, then 280 template nodes whose field is
      // 3,000 a's and b's: every name is a near miss all through every field.
      const spelt = (i: number) =>
        i.toString(2).padStart(13, '0').replace(/0/g, 'a').replace(/1/g, 'b')
      const steps = Array.from({ length: 10 }, (_, s) =>
        node(`s${s}`, 'step', {
          inline: true,
          code: `var ${Array.from({ length: 500 }, (_, i) => spelt(s * 500 + i)).join(',')}`,
        }),
      )
      const text = Array.from({ length: 3_000 }, (_, i) => ((i * 7) % 3 ? 'a' : 'b')).join('')
      const nodes = [...steps, ...templateNodes(280, { text: `${text} {{inputs.${spelt(7)}}}` })]
      const ir = workflow(
        nodes,
        nodes.slice(1).map((next, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: next.id })),
      )
      expect(generatedCodeProblems(ir)).toEqual([])
      const began = performance.now()
      const bundle = generateUniversalWorkflowBundle(ir, templateOf('  return null'))
      // About 0.5 s on a laptop; a shared CI runner takes several times that.
      expect(performance.now() - began).toBeLessThan(10_000)
      // The one name a field reads is passed to each node, and none of the others.
      const module = bundle.files.find((file) => file.path.includes('t279'))!.source
      expect(module).toContain(spelt(7))
      expect(module).not.toContain(spelt(8))
    }, 15_000)

    it('counts the modules it writes toward what it may write in all', () => {
      // One template of 500 KB used by 60 nodes: each node's module holds the whole body.
      const body = Array.from({ length: 21_000 }, (_, i) => `  const q${i} = ${i} + 1;`).join('\n')
      const nodes = templateNodes(60, { text: 'x' })
      const ir = workflow(
        nodes,
        nodes.slice(1).map((next, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: next.id })),
      )
      expect(() => generateUniversalWorkflowBundle(ir, templateOf(body))).toThrow(
        GENERATES_TOO_MUCH,
      )
      // 40 nodes of a 20 KB template are far from it.
      const small = workflow(nodes.slice(0, 40), ir.edges.slice(0, 39))
      expect(() =>
        generateUniversalWorkflowBundle(small, templateOf(body.slice(0, 20_000))),
      ).not.toThrow()
      // About 0.7 s on a laptop; a shared CI runner takes several times that.
    }, 15_000)
  })
})
