import { describe, it, expect } from 'vitest'
import { testCtx as ctx } from '../test-context.js'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { generateParallel as generateParallelImpl } from '@awaitstep/codegen'
import { recurseWithTestCtx as generateNodeCode } from '../test-context.js'

const generateParallel = (
  node: Parameters<typeof generateParallelImpl>[0],
  ir: Parameters<typeof generateParallelImpl>[1],
  generateNode: Parameters<typeof generateParallelImpl>[3],
  mode?: Parameters<typeof generateParallelImpl>[4],
) => generateParallelImpl(node, ir, ctx, generateNode, mode)

const V = '1.0.0'
const P = 'cloudflare'

function makeIR(parallelTargets: WorkflowNode[]): WorkflowIR {
  const parallel: WorkflowNode = {
    id: 'parallel-1',
    type: 'parallel',
    name: 'Run in parallel',
    position: { x: 0, y: 0 },
    version: V,
    provider: P,
    data: {},
  }

  return {
    metadata: { name: 'test', version: 1, createdAt: '', updatedAt: '' },
    nodes: [parallel, ...parallelTargets],
    edges: parallelTargets.map((t, i) => ({
      id: `e${i}`,
      source: 'parallel-1',
      target: t.id,
    })),
    entryNodeId: 'parallel-1',
  }
}

describe('generateParallel', () => {
  it('generates Promise.allSettled with branches', () => {
    const ir = makeIR([
      {
        id: 'a',
        type: 'step',
        name: 'Task A',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'return "a";' },
      },
      {
        id: 'b',
        type: 'step',
        name: 'Task B',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'return "b";' },
      },
    ])
    const node = ir.nodes[0]!
    const code = generateParallel(node, ir, generateNodeCode)
    expect(code).toContain('Promise.allSettled')
    expect(code).toContain('flow.step("Task A (a)"')
    expect(code).toContain('flow.step("Task B (b)"')
    expect(code).toContain('async () => {')
  })

  it('handles single branch', () => {
    const ir = makeIR([
      {
        id: 'a',
        type: 'step',
        name: 'Only task',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'return 1;' },
      },
    ])
    const node = ir.nodes[0]!
    const code = generateParallel(node, ir, generateNodeCode)
    expect(code).toContain('Promise.allSettled')
    expect(code).toContain('flow.step("Only task (a)"')
  })

  it('returns comment for no branches', () => {
    const ir: WorkflowIR = {
      metadata: { name: 'test', version: 1, createdAt: '', updatedAt: '' },
      nodes: [
        {
          id: 'parallel-1',
          type: 'parallel',
          name: 'Empty',
          position: { x: 0, y: 0 },
          version: V,
          provider: P,
          data: {},
        },
      ],
      edges: [],
      entryNodeId: 'parallel-1',
    }
    const node = ir.nodes[0]!
    const code = generateParallel(node, ir, generateNodeCode)
    expect(code).toBe('// parallel: no branches')
  })

  it('runs arms with steps as plain code reported as one block, never a step around steps', () => {
    const ir = makeIR([
      {
        id: 'a',
        type: 'step',
        name: 'A',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'return 1;' },
      },
    ])
    const node = ir.nodes[0]!
    const code = generateParallel(node, ir, generateNodeCode)
    expect(code).toContain('await flow.block("Run in parallel (parallel-1)"')
    expect(code).not.toContain('flow.step("Run in parallel (parallel-1)"')
    expect(code).toContain('return await Promise.allSettled')
  })

  it('runs arms of inline code only as plain code, so a resumed run runs them again', () => {
    const ir = makeIR([
      {
        id: 'a',
        type: 'step',
        name: 'A',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'const a = 1;', inline: true },
      },
    ])
    const node = ir.nodes[0]!
    const code = generateParallel(node, ir, generateNodeCode)
    expect(code).toContain('await flow.block("Run in parallel (parallel-1)"')
    expect(code).not.toContain('flow.step(')
  })

  it('returns each branch step variable so allSettled values are usable', () => {
    // Regression: branches of `async () => { const X = await flow.step(...) }`
    // had no return statement, so allSettled resolved every branch to
    // `undefined`. Branches that bind a variable (i.e. step has `return` in
    // body) must surface that var as the branch's promise value.
    const ir = makeIR([
      {
        id: 'title',
        type: 'step',
        name: 'title',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'return listing.title;' },
      },
      {
        id: 'desc',
        type: 'step',
        name: 'description',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'return listing.description;' },
      },
    ])
    const node = ir.nodes[0]!
    const code = generateParallel(node, ir, generateNodeCode)
    expect(code).toContain('return title;')
    expect(code).toContain('return desc;')
  })

  it('omits return for side-effect-only branch steps', () => {
    // Step nodes without a `return` in their code don't get a `const X =`
    // prefix, so there's nothing meaningful to surface; the branch resolves
    // to undefined as before.
    const ir = makeIR([
      {
        id: 'log',
        type: 'step',
        name: 'log',
        position: { x: 0, y: 0 },
        version: V,
        provider: P,
        data: { code: 'console.log("noop");' },
      },
    ])
    const node = ir.nodes[0]!
    const code = generateParallel(node, ir, generateNodeCode)
    expect(code).not.toMatch(/return\s+log\b/)
  })
})
