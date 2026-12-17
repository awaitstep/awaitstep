import { describe, expect, it } from 'vitest'
import type { ScriptIR, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { graphExpressionProblems, nodeReaders } from '@awaitstep/codegen'
import { generateScriptBundle, generateWorkflowBundle } from '../../codegen/generate.js'

// `{{inputs.name}}` in a node's field reads the value called `name` where the node runs. What the
// check accepts must be what the generated code has there, in a workflow and in a function alike.

const template = `export default async function(ctx) { return ctx.config.text }`
const options = { templateResolver: { getTemplate: () => template } }
const KINDS = ['workflow', 'script'] as const
type Kind = (typeof KINDS)[number]
type Graph = WorkflowIR | ScriptIR

function node(id: string, type: string, name: string, data: Record<string, unknown>): WorkflowNode {
  return {
    id,
    type,
    name,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }
}

/** A registry node whose one field is `text`. */
const say = (text: string) => node('say', 'say_it', 'Say It', { text })
const ping = (path: string) =>
  node('ping', 'http_request', 'Ping', { url: `https://x.example/${path}`, method: 'GET' })

function graph(kind: Kind, nodes: WorkflowNode[], pairs: [string, string, string?][]): Graph {
  const ir = {
    metadata: { name: 'T', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges: pairs.map(([source, target, label], index) => ({
      id: `e${index}`,
      source,
      target,
      ...(label && { label }),
    })),
    entryNodeId: nodes[0]!.id,
  }
  return (kind === 'script' ? { kind, ...ir } : ir) as Graph
}

/** Every file of the bundle the graph generates, as one text. */
function program(ir: Graph): string {
  const bundle =
    'kind' in ir && ir.kind === 'script'
      ? generateScriptBundle(ir as ScriptIR, options)
      : generateWorkflowBundle(ir as WorkflowIR, options)
  return bundle.files.map((file) => file.source).join('\n')
}

const problems = (ir: Graph) => graphExpressionProblems(ir).map((problem) => problem.message)

describe.each(KINDS)('{{inputs.name}} in a %s', (kind) => {
  it('reads a name an inline step declares, in a registry node, a built-in node and a step', () => {
    const ir = graph(
      kind,
      [
        node('fmt', 'step', 'Format Alert', { code: 'const message = "hi"', inline: true }),
        say('{{inputs.message}}'),
        ping('{{inputs.message}}'),
        node('up', 'step', 'Shout', { code: 'return String({{inputs.message}}).toUpperCase()' }),
      ],
      [
        ['fmt', 'say'],
        ['say', 'ping'],
        ['ping', 'up'],
      ],
    )
    expect(problems(ir)).toEqual([])
    const code = program(ir)
    // The registry node's module is handed the name and takes it out of its own inputs.
    expect(code).toContain('$Say_It({ env, inputs: { message } })')
    expect(code).toContain('const { message } = inputs;')
    expect(code).toContain('"text": message')
    // A built-in node's field stands in the body, where the name is.
    expect(code).toContain('url: `https://x.example/${message}`')
    // A step's module reads it through its inputs, and its call hands it over.
    expect(code).toContain('return String(inputs.message).toUpperCase()')
    expect(code).toMatch(/\$Shout\(stepArgs\(\{ env, event, inputs: \{ message \}, ctx \}\)\)/)
    // Removing or renaming the inline step is told who reads its name.
    expect(nodeReaders(ir as WorkflowIR, 'fmt').map((reader) => reader.nodeId)).toEqual([
      'say',
      'ping',
      'up',
    ])
  })

  it('reads a loop’s item and index under the names the loop’s code gives them', () => {
    const loop = node('lp', 'loop', 'Loop', {
      loopType: 'forEach',
      collection: '[1,2,3]',
      itemVar: 'row',
    })
    const builtin = graph(
      kind,
      [loop, ping('{{inputs.index}}/{{inputs.row}}')],
      [['lp', 'ping', 'body']],
    )
    expect(problems(builtin)).toEqual([])
    const code = program(builtin)
    expect(code).toContain('for (const [_loop_i, row] of ([1,2,3]).entries()) {')
    expect(code).toContain('url: `https://x.example/${_loop_i}/${row}`')

    // A registry node alone in the body: the loop still declares the counter its call hands over.
    const registry = graph(kind, [loop, say('{{inputs.index}}')], [['lp', 'say', 'body']])
    expect(problems(registry)).toEqual([])
    const withRegistry = program(registry)
    expect(withRegistry).toContain('for (const [_loop_i, row] of ([1,2,3]).entries()) {')
    expect(withRegistry).toContain('$Say_It({ env, inputs: { index: _loop_i } })')

    // Outside the loop neither name is there.
    const outside = graph(
      kind,
      [loop, node('in', 'step', 'In', { code: 'return 1' }), ping('{{inputs.row}}')],
      [
        ['lp', 'in', 'body'],
        ['lp', 'ping'],
      ],
    )
    expect(problems(outside)).toEqual([expect.stringContaining('is called “row”')])
  })

  it('reads a catch arm’s error under the name the catch gives it', () => {
    const ir = graph(
      kind,
      [
        node('tc', 'try_catch', 'Guard', {}),
        node('risky', 'step', 'Risky', { code: 'throw new Error("x")' }),
        ping('{{inputs.error.message}}'),
        say('{{inputs.error.message}}'),
      ],
      [
        ['tc', 'risky', 'try'],
        ['tc', 'ping', 'catch'],
        ['ping', 'say'],
      ],
    )
    expect(problems(ir)).toEqual([])
    const code = program(ir)
    expect(code).toContain('url: `https://x.example/${err.message}`')
    expect(code).toContain('$Say_It({ env, inputs: { error: err } })')
    expect(code).toContain('"text": error.message')
  })

  it('writes the name as it is, never as the node whose id it matches', () => {
    const ir = graph(
      kind,
      [
        node('message', 'step', 'Get Price', { code: 'return 5' }),
        node('fmt', 'step', 'Format', {
          code: 'const message = "hi"\nconst total_ = 1\nconst a__b = 2',
          inline: true,
        }),
        ping('{{inputs.message}}/{{inputs.total_}}/{{inputs.a__b}}'),
      ],
      [
        ['message', 'fmt'],
        ['fmt', 'ping'],
      ],
    )
    expect(problems(ir)).toEqual([])
    expect(program(ir)).toContain('url: `https://x.example/${message}/${total_}/${a__b}`')
  })

  it.each([
    ['a misspelt name', '{{inputs.mesage}}', 'mesage'],
    ['a step that returns nothing', '{{inputs.No_Ret}}', 'No_Ret'],
    ['an inline step’s own name, which holds no value', '{{inputs.Format_Alert}}', 'Format_Alert'],
    ['a name declared after the node', '{{inputs.later}}', 'later'],
    ['the inputs object itself', '{{inputs.inputs}}', 'inputs'],
  ])('refuses %s: the generated code has no such name there', (_case, text, name) => {
    const ir = graph(
      kind,
      [
        node('fmt', 'step', 'Format Alert', {
          code: 'const message = "hi"\nconst inputs = 1',
          inline: true,
        }),
        node('noret', 'step', 'No Ret', { code: 'console.log(1)' }),
        say(text),
        node('after', 'step', 'After', { code: 'const later = 2', inline: true }),
      ],
      [
        ['fmt', 'noret'],
        ['noret', 'say'],
        ['say', 'after'],
      ],
    )
    expect(problems(ir)).toEqual([
      `Nothing before this node is called “${name}”. {{inputs.name}} reads an earlier step, or a name an earlier inline step declares.`,
    ])
  })
})
