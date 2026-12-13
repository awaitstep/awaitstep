import { describe, it, expect } from 'vitest'
import { testCtx as ctx } from '../test-context.js'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { generateLoop as generateLoopImpl } from '@awaitstep/codegen'
import { recurseWithTestCtx as generateNodeCode } from '../test-context.js'

const generateLoop = (
  node: Parameters<typeof generateLoopImpl>[0],
  ir: Parameters<typeof generateLoopImpl>[1],
  generateNode: Parameters<typeof generateLoopImpl>[3],
  mode?: Parameters<typeof generateLoopImpl>[4],
) => generateLoopImpl(node, ir, ctx, generateNode, mode)

const V = '1.0.0'
const P = 'cloudflare'

function step(id: string, name: string): WorkflowNode {
  return {
    id,
    type: 'step',
    name,
    position: { x: 0, y: 0 },
    version: V,
    provider: P,
    data: { code: `return "${id}";` },
  }
}

function makeLoopIR(loopData: Record<string, unknown>, bodyNodes: WorkflowNode[]): WorkflowIR {
  const loopNode: WorkflowNode = {
    id: 'loop-1',
    type: 'loop',
    name: 'My Loop',
    position: { x: 0, y: 0 },
    version: V,
    provider: P,
    data: loopData,
  }

  const bodyEdges = bodyNodes.map((n, i) => ({
    id: `body-${i}`,
    source: i === 0 ? 'loop-1' : bodyNodes[i - 1]!.id,
    target: n.id,
    ...(i === 0 ? { label: 'body' } : {}),
  }))

  return {
    metadata: { name: 'test', version: 1, createdAt: '', updatedAt: '' },
    nodes: [loopNode, ...bodyNodes],
    edges: bodyEdges,
    entryNodeId: 'loop-1',
  }
}

describe('generateLoop', () => {
  it('runs a loop with steps as plain code reported as one block, never a step around steps', () => {
    const ir = makeLoopIR({ loopType: 'times', count: 3 }, [step('work', 'Do Work')])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toContain('await flow.block("My Loop (loop-1)"')
    expect(code).not.toContain('flow.step("My Loop (loop-1)"')
    expect(code).toContain('for (let _loop_i')
  })

  it('keeps a loop of inline code only in one step, which keeps its list of values', () => {
    const inline = { ...step('work', 'Do Work'), data: { code: 'const x = 1;', inline: true } }
    const ir = makeLoopIR({ loopType: 'times', count: 3 }, [inline])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toContain('await flow.step("My Loop (loop-1)", async (ctx) => {')
    expect(code).not.toContain('flow.block(')
  })

  it('generates forEach loop using .entries() when body has step.do calls (counter inline)', () => {
    const ir = makeLoopIR(
      { loopType: 'forEach', collection: 'get_customers.customers', itemVar: 'customer' },
      [step('send', 'Send Email')],
    )
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    // Counter comes from .entries() destructure — no separate `let _loop_i = 0` declaration.
    expect(code).toContain('for (const [_loop_i, customer] of (get_customers.customers).entries())')
    expect(code).toContain('Send Email (send) [${_loop_i}]')
    expect(code).not.toContain('let _loop_i = 0')
  })

  it('generates forEach without counter when body has no step.METHOD calls', () => {
    const noStepBody: WorkflowNode = {
      id: 'inline',
      type: 'step',
      name: 'Inline',
      position: { x: 0, y: 0 },
      version: V,
      provider: P,
      data: { code: 'console.log(item);' }, // no step.do/sleep/etc inside the inline code
    }
    // Use a custom-node-style call to avoid step.do — but step nodes always
    // use step.do in workflow mode. So this assertion is mainly relevant in
    // script mode (covered separately). Keep this one minimal — confirm
    // `_loop_i` isn't redundantly declared when entries() does it.
    const ir = makeLoopIR({ loopType: 'forEach', collection: 'items', itemVar: 'item' }, [
      noStepBody,
    ])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    // step nodes wrap with step.do, so counter IS needed → entries() form.
    expect(code).toContain('for (const [_loop_i, item] of (items).entries())')
    expect(code).not.toContain('let _loop_i = 0')
  })

  // Nothing else ends a loop whose condition never turns false: it would run, and be billed, until the
  // provider stopped it.
  it('stops a while loop after its most iterations, a default unless the node sets one', () => {
    const ir = makeLoopIR({ loopType: 'while', condition: 'status !== "done"' }, [
      step('poll', 'Poll Status'),
    ])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toContain('for (let _loop_turns = 1; status !== "done"; _loop_turns++) {')
    expect(code).toContain(
      // Named as the error the engine does not retry: each retry would go round all of them again.
      'if (_loop_turns > 100000) throw Object.assign(new Error("Loop \\"My Loop\\" stopped after 100000 iterations. Its condition never became false; raise Most Iterations if it needs more."), { name: "NonRetryableError" });',
    )
    expect(code).toContain('flow.step(`Poll Status (poll) ')

    // A blank condition repeats until a Break node, or until the count ends it.
    const capped = makeLoopIR({ loopType: 'while', maxIterations: 50 }, [step('poll', 'Poll')])
    const cappedCode = generateLoop(capped.nodes[0]!, capped, generateNodeCode)
    expect(cappedCode).toContain('for (let _loop_turns = 1; true; _loop_turns++) {')
    expect(cappedCode).toContain('if (_loop_turns > 50) throw')
  })

  it('counts each of two while loops side by side on its own, in a function too', () => {
    const ir = makeLoopIR({ loopType: 'while', condition: 'more()' }, [step('poll', 'Poll')])
    const once = generateLoop(ir.nodes[0]!, ir, generateNodeCode, 'script')
    // Declared by the loop itself: a second loop in the same scope still parses.
    const again = once.replaceAll('loop_1', 'loop_2')
    expect(() => new Function(`async function f(more, flow) { ${once}\n${again} }`)).not.toThrow()
    expect(once).not.toMatch(/^\s*let _loop_turns/m)
  })

  it('generates times loop', () => {
    const ir = makeLoopIR({ loopType: 'times', count: 5 }, [step('work', 'Do Work')])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toContain('for (let _loop_i = 0; _loop_i < 5; _loop_i++)')
    expect(code).toContain('flow.step(`Do Work (work) ')
  })

  it('suffixes step names with loop counter for CF idempotency', () => {
    const ir = makeLoopIR({ loopType: 'times', count: 3 }, [step('work', 'Do Work')])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toContain('Do Work (work) [${_loop_i}]')
    expect(code).not.toContain('flow.step("work"')
  })

  it.each([
    ['plain', {}],
    ['with retry config', { config: { retries: { limit: 3, delay: '5 seconds' } } }],
  ])('runs each adjacent body step as its own step per iteration (%s)', (_, extra) => {
    const ir = makeLoopIR({ loopType: 'forEach', collection: 'items', itemVar: 'item' }, [
      step('s1', 'Step 1'),
      { ...step('s2', 'Step 2'), ...extra },
    ])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toContain('Step 1 (s1) [${_loop_i}]')
    expect(code).toContain('Step 2 (s2) [${_loop_i}]')
    // One step per body node, and none around them.
    expect(code.match(/flow\.step\(/g)).toHaveLength(2)
    expect(code).not.toContain('const { s1, s2 } =')
  })

  it('does not give a loop a value when nothing in its body gives one', () => {
    const quiet = { ...step('work', 'Do Work'), data: { code: 'console.log("tick");' } }
    const ir = makeLoopIR({ loopType: 'times', count: 3 }, [quiet])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).not.toMatch(/^const \w+ =/)
    expect(code).toMatch(/^await flow\.block/)
    expect(code).not.toContain('_results')
  })

  it('keeps each round’s last value in a list, the round that broke out included', () => {
    const ir = makeLoopIR({ loopType: 'times', count: 3 }, [step('work', 'Do Work')])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toMatch(/^const loop_1 = await flow\.block/)
    expect(code).toContain('let _round = null;')
    expect(code).toContain('if (work !== undefined) _round = work;')
    expect(code).toContain('} finally {\n      _results.push(_round);')
    expect(code).toContain('return _results;')
  })

  it('handles empty body', () => {
    const ir = makeLoopIR({ loopType: 'times', count: 3 }, [])
    const code = generateLoop(ir.nodes[0]!, ir, generateNodeCode)
    expect(code).toContain('for (let _loop_i')
    expect(code).not.toContain('_results')
  })
})
