import { describe, expect, it } from 'vitest'
import { validateIR, type WorkflowIR, type WorkflowNode } from '@awaitstep/ir'
import { generatedCodeProblems } from '../generated-code-problems.js'
import { generateUniversalWorkflow } from '../graph/universal.js'
import { stepsRun } from './fixtures/steps-run.js'

function node(id: string, type: string, data: Record<string, unknown> = {}): WorkflowNode {
  return {
    id,
    type,
    name: id,
    version: '1.0.0',
    provider: 'cloudflare',
    position: { x: 0, y: 0 },
    data,
  }
}

const step = (id: string) =>
  node(id, 'step', { code: `export default async function run() { return 1 }\n` })

const branch = (id: string, arms: [label: string, condition: string][]) =>
  node(id, 'branch', { branches: arms.map(([label, condition]) => ({ label, condition })) })

function workflow(nodes: WorkflowNode[], edges: [string, string, string?][]): WorkflowIR {
  return {
    kind: 'workflow',
    irVersion: 3,
    metadata: { name: 'w', version: 1, createdAt: 't', updatedAt: 't' },
    nodes,
    edges: edges.map(([source, target, label]) => ({
      id: `${source}-${target}-${label ?? ''}`,
      source,
      target,
      ...(label !== undefined && { label }),
    })),
    entryNodeId: nodes[0]!.id,
  } as WorkflowIR
}

// The steps run, in order. Stub steps finish at once, so an arm runs up to its
// first wait before the next arm starts; a step that throws ends its arm there.
type Run = [values: Record<string, unknown>, throwing: string[], steps: string[]]

// A node every way through a container meets at, connected inside an outer
// arm: it runs right after that container, in that arm, as the canvas draws it.
describe('a node a container’s ways meet at after it, inside an arm', () => {
  it.each<[string, WorkflowIR, Run[]]>([
    [
      'after a try/catch in a parallel arm, before what follows the parallel',
      workflow(
        [
          step('load'),
          node('prep', 'parallel'),
          node('price', 'try_catch'),
          step('live'),
          step('cached'),
          step('save'),
          step('reserve'),
          step('ship'),
        ],
        [
          ['load', 'prep'],
          ['prep', 'price'],
          ['prep', 'reserve'],
          ['price', 'live', 'try'],
          ['price', 'cached', 'catch'],
          ['live', 'save'],
          ['cached', 'save'],
          ['prep', 'ship', 'then'],
        ],
      ),
      [
        [{}, [], ['load', 'live', 'reserve', 'save', 'ship']],
        // A stub that throws fails at once: its catch runs before the other arm starts.
        [{}, ['live'], ['load', 'live', 'cached', 'reserve', 'save', 'ship']],
        // Its arm failed before it: the parallel goes on, it does not run.
        [{}, ['live', 'cached'], ['load', 'live', 'cached', 'reserve', 'ship']],
      ],
    ],
    [
      'after a branch with no else in a parallel arm, its then leading there too',
      workflow(
        [
          step('load'),
          node('prep', 'parallel'),
          branch('gate', [['a', 'load.a']]),
          step('x'),
          step('j'),
          step('other'),
          step('after'),
        ],
        [
          ['load', 'prep'],
          ['prep', 'gate'],
          ['prep', 'other'],
          ['gate', 'x', 'a'],
          ['x', 'j'],
          ['gate', 'j', 'then'],
          ['prep', 'after', 'then'],
        ],
      ),
      [
        [{ a: true }, [], ['load', 'x', 'other', 'j', 'after']],
        [{}, [], ['load', 'j', 'other', 'after']],
      ],
    ],
    [
      'after a branch’s then path that its arm meets too, in a parallel arm',
      workflow(
        [
          step('load'),
          node('prep', 'parallel'),
          branch('gate', [['a', 'load.a']]),
          step('x'),
          step('next'),
          step('j'),
          step('other'),
        ],
        [
          ['load', 'prep'],
          ['prep', 'gate'],
          ['prep', 'other'],
          ['gate', 'x', 'a'],
          ['gate', 'next', 'then'],
          ['x', 'j'],
          ['next', 'j'],
        ],
      ),
      [
        [{ a: true }, [], ['load', 'x', 'other', 'next', 'j']],
        // Its arm failed before it: it does not run.
        [{}, ['next'], ['load', 'next', 'other']],
      ],
    ],
    [
      'after a parallel’s paths in a branch’s path, not on the other path',
      workflow(
        [
          step('load'),
          branch('gate', [
            ['go', 'load.go'],
            ['skip', ''],
          ]),
          node('both', 'parallel'),
          step('a'),
          step('b'),
          step('j'),
          step('s'),
        ],
        [
          ['load', 'gate'],
          ['gate', 'both', 'go'],
          ['gate', 's', 'skip'],
          ['both', 'a'],
          ['both', 'b'],
          ['a', 'j'],
          ['b', 'j'],
        ],
      ),
      [
        [{ go: true }, [], ['load', 'a', 'b', 'j']],
        [{}, [], ['load', 's']],
      ],
    ],
    [
      'after a branch with no else in a loop’s body, every round',
      workflow(
        [
          step('load'),
          node('each', 'loop', { loopType: 'times', count: 2 }),
          branch('gate', [
            ['a', 'load.a'],
            ['b', 'load.b'],
          ]),
          step('x'),
          step('y'),
          step('j'),
        ],
        [
          ['load', 'each'],
          ['each', 'gate', 'body'],
          ['gate', 'x', 'a'],
          ['gate', 'y', 'b'],
          ['x', 'j'],
          ['y', 'j'],
          ['gate', 'j', 'then'],
        ],
      ),
      [
        [{ a: true }, [], ['load', 'x', 'j', 'x', 'j']],
        [{}, [], ['load', 'j', 'j']],
      ],
    ],
  ])('runs it %s', async (_shape, ir, runs) => {
    expect(validateIR(ir).ok).toBe(true)
    expect(generatedCodeProblems(ir)).toEqual([])
    const code = generateUniversalWorkflow(ir)
    for (const [values, throwing, steps] of runs) {
      expect(await stepsRun(code, values, throwing)).toEqual(steps)
    }
  })

  // Each would run after the Parallel, waiting for its other arms and even when its own arm failed.
  it.each<[string, WorkflowIR, string[]]>([
    [
      'a node only some ways through a branch reach (its third path ends)',
      workflow(
        [
          node('prep', 'parallel'),
          branch('pick', [
            ['a', 'event.payload.x'],
            ['b', 'event.payload.y'],
            ['c', ''],
          ]),
          step('a'),
          step('b'),
          step('c'),
          step('save'),
          step('reserve'),
        ],
        [
          ['prep', 'pick'],
          ['prep', 'reserve'],
          ['pick', 'a', 'a'],
          ['pick', 'b', 'b'],
          ['pick', 'c', 'c'],
          ['a', 'save'],
          ['b', 'save'],
        ],
      ),
      ['save'],
    ],
    [
      'where a try/catch’s paths meet, when its own then leads elsewhere',
      workflow(
        [
          node('prep', 'parallel'),
          node('price', 'try_catch'),
          step('live'),
          step('cached'),
          step('save'),
          step('log'),
          step('reserve'),
        ],
        [
          ['prep', 'price'],
          ['prep', 'reserve'],
          ['price', 'live', 'try'],
          ['price', 'cached', 'catch'],
          ['live', 'save'],
          ['cached', 'save'],
          ['price', 'log', 'then'],
        ],
      ),
      ['save'],
    ],
    [
      'the paths of a plain fan-out after a branch’s merge',
      workflow(
        [
          node('prep', 'parallel'),
          branch('gate', [
            ['a', 'event.payload.x'],
            ['b', ''],
          ]),
          step('xa'),
          step('xb'),
          step('j'),
          step('x'),
          step('y'),
          step('m'),
          step('other'),
        ],
        [
          ['prep', 'gate'],
          ['prep', 'other'],
          ['gate', 'xa', 'a'],
          ['gate', 'xb', 'b'],
          ['xa', 'j'],
          ['xb', 'j'],
          ['gate', 'j', 'then'],
          ['j', 'x'],
          ['j', 'y'],
          ['x', 'm'],
          ['y', 'm'],
        ],
      ),
      ['x', 'y'],
    ],
  ])('refuses %s inside one arm of a Parallel', (_shape, ir, misplaced) => {
    expect(validateIR(ir).ok).toBe(true)
    expect(generatedCodeProblems(ir).map((problem) => problem.nodeId)).toEqual(misplaced)
  })
})
