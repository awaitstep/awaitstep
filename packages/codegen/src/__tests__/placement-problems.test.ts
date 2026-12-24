import { describe, expect, it } from 'vitest'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { placementProblems } from '../placement-problems.js'

const node = (id: string, type: string, data: Record<string, unknown> = {}): WorkflowNode => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  version: '1.0.0',
  data,
})
const step = (id: string) => node(id, 'step', { code: `const ${id}_v = 1;`, inline: true })
/** A branch whose path labelled `else` has no condition. */
const branch = (id: string, labels: string[]) =>
  node(id, 'branch', {
    branches: labels.map((label) => ({ label, condition: label === 'else' ? '' : 'ok' })),
  })
const loop = (id: string) => node(id, 'loop', { loopType: 'times', count: 2 })

function graph(nodes: WorkflowNode[], edges: [string, string, string?][]): WorkflowIR {
  return {
    metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges: edges.map(([source, target, label]) => ({
      id: `${source}-${target}`,
      source,
      target,
      ...(label !== undefined && { label }),
    })),
    entryNodeId: nodes[0]!.id,
  }
}

const misplaced = (ir: WorkflowIR) => placementProblems(ir).map((problem) => problem.nodeId)

describe('placementProblems', () => {
  it.each([
    [
      'a fan-out inside a loop',
      graph(
        [loop('L'), step('a'), step('x'), step('y')],
        [
          ['L', 'a', 'body'],
          ['a', 'x'],
          ['a', 'y'],
        ],
      ),
      ['x', 'y'],
    ],
    [
      'a join of only some of a branch’s paths',
      graph(
        [branch('B', ['x', 'y', 'z']), step('a'), step('b'), step('c'), step('m')],
        [
          ['B', 'a', 'x'],
          ['B', 'b', 'y'],
          ['B', 'c', 'z'],
          ['a', 'm'],
          ['b', 'm'],
        ],
      ),
      ['m'],
    ],
    [
      'a fan-out in a try/catch’s catch path',
      graph(
        [node('T', 'try_catch'), step('a'), step('b'), step('x'), step('y')],
        [
          ['T', 'a', 'try'],
          ['T', 'b', 'catch'],
          ['b', 'x'],
          ['b', 'y'],
        ],
      ),
      ['x', 'y'],
    ],
    [
      'a node a loop’s body and its then connection both lead to',
      graph(
        [loop('L'), step('a'), step('x')],
        [
          ['L', 'a', 'body'],
          ['L', 'x', 'then'],
          ['a', 'x'],
        ],
      ),
      ['x'],
    ],
    [
      'a fan-out after the merge of a branch with no else path, which would run when no path matches',
      graph(
        [branch('B', ['x', 'y']), step('a'), step('b'), step('m'), step('n1'), step('n2')],
        [
          ['B', 'a', 'x'],
          ['B', 'b', 'y'],
          ['a', 'm'],
          ['b', 'm'],
          ['m', 'n1'],
          ['m', 'n2'],
        ],
      ),
      ['n1', 'n2'],
    ],
  ])('refuses %s, which would run after the container', (_shape, ir, nodeIds) => {
    expect(misplaced(ir)).toEqual(nodeIds)
  })

  it.each([
    [
      'the join of a top-level Parallel’s paths',
      graph(
        [node('P', 'parallel'), step('a'), step('b'), step('j')],
        [
          ['P', 'a'],
          ['P', 'b'],
          ['a', 'j'],
          ['b', 'j'],
        ],
      ),
    ],
    [
      'the join of a top-level try/catch',
      graph(
        [node('T', 'try_catch'), step('a'), step('b'), step('j')],
        [
          ['T', 'a', 'try'],
          ['T', 'b', 'catch'],
          ['a', 'j'],
          ['b', 'j'],
        ],
      ),
    ],
    [
      'a merge of every path of a branch',
      graph(
        [branch('B', ['x', 'else']), step('a'), step('b'), step('m')],
        [
          ['B', 'a', 'x'],
          ['B', 'b', 'else'],
          ['a', 'm'],
          ['b', 'm'],
        ],
      ),
    ],
    [
      'a node on a nested Parallel’s then connection inside a loop',
      graph(
        [loop('L'), node('P', 'parallel'), step('a'), step('b'), step('after')],
        [
          ['L', 'P', 'body'],
          ['P', 'a'],
          ['P', 'b'],
          ['P', 'after', 'then'],
        ],
      ),
    ],
    [
      'a node on a loop’s then connection',
      graph(
        [loop('L'), step('a'), step('after')],
        [
          ['L', 'a', 'body'],
          ['L', 'after', 'then'],
        ],
      ),
    ],
    [
      'nodes after a branch’s merge',
      graph(
        [branch('B', ['x', 'else']), step('a'), step('b'), step('m'), step('n1'), step('n2')],
        [
          ['B', 'a', 'x'],
          ['B', 'b', 'else'],
          ['a', 'm'],
          ['b', 'm'],
          ['m', 'n1'],
          ['m', 'n2'],
        ],
      ),
    ],
    [
      'the join of a Parallel after a branch’s merge',
      graph(
        [branch('B', ['x', 'else']), step('a'), step('b'), step('m'), node('P', 'parallel'), step('p1'), step('p2'), step('j')], // prettier-ignore
        [['B', 'a', 'x'], ['B', 'b', 'else'], ['a', 'm'], ['b', 'm'], ['m', 'P'], ['P', 'p1'], ['P', 'p2'], ['p1', 'j'], ['p2', 'j']], // prettier-ignore
      ),
    ],
    [
      'a node every path of nested branches reaches',
      graph(
        [branch('B', ['x', 'else']), branch('C', ['p', 'else']), step('a'), step('b'), step('m1'), step('c'), step('m2')], // prettier-ignore
        [['B', 'C', 'x'], ['B', 'c', 'else'], ['C', 'a', 'p'], ['C', 'b', 'else'], ['a', 'm1'], ['b', 'm1'], ['m1', 'm2'], ['c', 'm2']], // prettier-ignore
      ),
    ],
    [
      'a branch’s path joining its then connection',
      graph(
        [branch('B', ['x']), step('a'), step('after')],
        [
          ['B', 'a', 'x'],
          ['B', 'after', 'then'],
          ['a', 'after'],
        ],
      ),
    ],
    [
      'a wait’s path joining its then connection',
      graph(
        [
          node('W', 'wait_for_event', { eventType: 'go', timeout: '1 hour' }),
          step('a'),
          step('after'),
        ],
        [
          ['W', 'a', 'onEvent'],
          ['W', 'after', 'then'],
          ['a', 'after'],
        ],
      ),
    ],
    [
      'the join of a nested Parallel’s paths inside a Parallel, which runs after the outer one',
      graph(
        [node('P', 'parallel'), node('Q', 'parallel'), step('a'), step('b'), step('c'), step('j')],
        [
          ['P', 'Q'],
          ['P', 'c'],
          ['Q', 'a'],
          ['Q', 'b'],
          ['a', 'j'],
          ['b', 'j'],
        ],
      ),
    ],
  ])('accepts %s', (_shape, ir) => {
    expect(placementProblems(ir)).toEqual([])
  })

  it('refuses a misplaced node even when another part of the graph leads back into a merge', () => {
    // mm, D's merge, ends its arm and so goes on to D's then node t, which leads back to mm.
    const ir = graph(
      [
        step('S'),
        branch('B', ['x', 'y', 'z']),
        step('a'),
        step('b'),
        step('c'),
        step('m'),
        branch('D', ['x', 'else']),
        step('p'),
        step('q'),
        step('mm'),
        step('t'),
      ],
      [
        ['S', 'B'],
        ['B', 'a', 'x'],
        ['B', 'b', 'y'],
        ['B', 'c', 'z'],
        ['a', 'm'],
        ['b', 'm'],
        ['S', 'D'],
        ['D', 'p', 'x'],
        ['D', 'q', 'else'],
        ['p', 'mm'],
        ['q', 'mm'],
        ['D', 't', 'then'],
        ['t', 'mm'],
      ],
    )
    expect(misplaced(ir)).toContain('m')
  })

  it.each([
    ['the loop’s edge last', ['a', 'b', 'l']],
    ['the loop’s edge first', ['l', 'a', 'b']],
  ])('refuses a join a loop’s body also enters, with %s', (_order, sources) => {
    const ir = graph(
      [node('P', 'parallel'), node('Q', 'parallel'), loop('L'), step('a'), step('b'), step('l'), step('j')], // prettier-ignore
      [
        ['P', 'Q'],
        ['P', 'L'],
        ['Q', 'a'],
        ['Q', 'b'],
        ['L', 'l', 'body'],
        ...sources.map((source): [string, string] => [source, 'j']),
      ],
    )
    expect(misplaced(ir)).toEqual(['j'])
  })

  it('ends on containers that sit in each other’s paths (a cycle)', () => {
    const ir = graph(
      [node('A', 'parallel'), node('B', 'parallel'), step('x'), step('y'), step('j')],
      [
        ['A', 'B'],
        ['B', 'A'],
        ['B', 'x'],
        ['A', 'y'],
        ['x', 'j'],
        ['y', 'j'],
      ],
    )
    expect(() => placementProblems(ir)).not.toThrow()
  })

  it('ends on a cycle of then connections a block’s paths meet in', () => {
    // X's paths meet at Y, whose then leads to Z, whose then leads back to Y.
    const ir = graph(
      [
        step('s'),
        node('P', 'parallel'),
        node('X', 'parallel'),
        node('Y', 'parallel'),
        node('Z', 'parallel'),
        step('a'),
        step('b'),
        step('c'),
      ],
      [
        ['s', 'P'],
        ['P', 'X'],
        ['X', 'a'],
        ['X', 'Y', 'then'],
        ['Y', 'b'],
        ['Y', 'Z', 'then'],
        ['Z', 'c'],
        ['Z', 'Y', 'then'],
      ],
    )
    const started = performance.now()
    expect(() => placementProblems(ir)).not.toThrow()
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('judges a 20,000-node path without running out of stack', () => {
    // A Parallel whose one path is a long chain into the node both paths join.
    const chain = Array.from({ length: 20_000 }, (_, i) => step(`c${i}`))
    const ir = graph(
      [node('P', 'parallel'), ...chain, step('short'), step('j')],
      [
        ['P', 'c0'],
        ['P', 'short'],
        ...chain.slice(1).map((n, i): [string, string] => [`c${i}`, n.id]),
        ['c19999', 'j'],
        ['short', 'j'],
      ],
    )
    expect(placementProblems(ir)).toEqual([])
  })

  it('judges 3,000 joins after a 3,000-node path within seconds', () => {
    // Every join is entered from the path's end and from outside the branch.
    const chain = Array.from({ length: 3000 }, (_, i) => step(`c${i}`))
    const joins = Array.from({ length: 3000 }, (_, i) => step(`j${i}`))
    const ir = graph(
      [step('start'), branch('B', ['x', 'else']), ...chain, step('other'), ...joins],
      [
        ['start', 'B'],
        ['start', 'other'],
        ['B', 'c0', 'x'],
        ...chain.slice(1).map((n, i): [string, string] => [`c${i}`, n.id]),
        ...joins.flatMap((j): [string, string][] => [
          ['c2999', j.id],
          ['other', j.id],
        ]),
      ],
    )
    const started = performance.now()
    expect(placementProblems(ir)).toHaveLength(3000)
    // A fraction of this on a laptop; a shared CI runner takes several times that.
    expect(performance.now() - started).toBeLessThan(3_000)
  })

  it('names the container, the node before and the fix', () => {
    // Two of the branch's three paths lead to j: written after it, j would run on the third too.
    const ir = graph(
      [loop('L'), branch('B', ['x', 'y', 'z']), step('a'), step('b'), step('c'), step('j')],
      [
        ['L', 'B', 'body'],
        ['B', 'a', 'x'],
        ['B', 'b', 'y'],
        ['B', 'c', 'z'],
        ['a', 'j'],
        ['b', 'j'],
      ],
    )
    expect(placementProblems(ir)).toEqual([
      {
        path: 'nodes.j.data',
        nodeId: 'j',
        message:
          '"j" is connected inside "L" (after "a"), but would run after it instead. Connect it to one node inside "L", or to the "then" connection of the container whose paths it joins.',
      },
    ])
  })
})
