import { describe, expect, it } from 'vitest'
import type { Edge, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { generateUniversalWorkflow } from '../graph/universal.js'
import { indent } from '../format.js'
import { builtinGenerators } from '../graph/generator-registry.js'
import type { GeneratorLookup, NodeGeneratorArgs } from '../node-generator.js'
import { normalizeStepModule, stepBodyFromModule } from '../step-module.js'

const TEXT = '`Order shipped\nCarrier: ${carrier}\n  Tracking: 12`'
const CODE = `const text = ${TEXT}\nconst sent = { text }`

const node = (id: string, type: string, data: Record<string, unknown>): WorkflowNode => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  version: '1.0.0',
  data,
})
const inline = (id: string) => node(id, 'step', { inline: true, code: CODE })
const graph = (nodes: WorkflowNode[], edges: [string, string, string?][]): WorkflowIR => ({
  metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
  nodes,
  edges: edges.map(([source, target, label], i): Edge => ({ id: `e${i}`, source, target, label })),
  entryNodeId: nodes[0]!.id,
})

describe('multi-line text in code', () => {
  it.each([
    ['at the top level', graph([inline('say')], [])],
    [
      'inside a branch in a loop',
      graph(
        [
          node('each', 'loop', { loopType: 'forEach', collection: 'orders' }),
          node('if', 'branch', { branches: [{ label: 'yes', condition: 'ready' }] }),
          inline('say'),
        ],
        [
          ['each', 'if', 'body'],
          ['if', 'say', 'yes'],
        ],
      ),
    ],
    [
      'in the condition of a nested branch',
      graph(
        [
          node('each', 'loop', { loopType: 'forEach', collection: 'orders' }),
          node('if', 'branch', { branches: [{ label: 'yes', condition: `text === ${TEXT}` }] }),
          node('say', 'step', { inline: true, code: 'const said = 1' }),
        ],
        [
          ['each', 'if', 'body'],
          ['if', 'say', 'yes'],
        ],
      ),
    ],
    [
      'in the body of a request',
      graph(
        [
          node('post', 'http_request', {
            url: 'https://example.com',
            method: 'POST',
            body: TEXT,
          }),
        ],
        [],
      ),
    ],
  ])('is generated exactly as written %s', (_, ir) => {
    expect(generateUniversalWorkflow(ir)).toContain(TEXT)
  })

  it('stays as written when a step becomes a module and goes back to inline', () => {
    const module = normalizeStepModule(CODE, 'say', [])
    expect(module).toContain(TEXT)
    expect(stepBodyFromModule(module)).toBe(`${CODE}\n`)
  })

  it('keeps the character the layout marks text with', () => {
    const code = 'const odd = `\uFFFE\n\uFFFEa\n  \uFFFE`'
    expect(indent(code, 2)).toBe(`  ${code}`)
  })

  it('leaves no mark in code whose text starts on the line of an import', () => {
    const code = 'import x from "y"; const t = `one\nimport {\ntwo from "z"`'
    const ir = graph([node('say', 'step', { inline: true, code })], [])
    expect(generateUniversalWorkflow(ir)).not.toContain('\uFFFE')
  })

  it.each(['generates it itself', 'wraps the built-in one'])(
    'gives plain code to a container generator that %s',
    (how) => {
      const seen: string[] = []
      const generate = (args: NodeGeneratorArgs): string => {
        const code =
          how === 'wraps the built-in one'
            ? builtinGenerators.get('try_catch')!.generate(args)
            : args.recurse(args.ir.nodes[1]!, args.ir)
        seen.push(code)
        return code
      }
      const generators: GeneratorLookup = {
        get: (type) => (type === 'try_catch' ? { type, generate } : builtinGenerators.get(type)),
      }
      const ir = graph([node('try', 'try_catch', {}), inline('say')], [['try', 'say', 'try']])
      expect(generateUniversalWorkflow(ir, { generators })).toContain(TEXT)
      expect(seen).toEqual([expect.stringContaining(TEXT)])
    },
  )

  it('calls a generator on its own object', () => {
    class Custom {
      type = 'http_request'
      host = 'example.org'
      generate(): string {
        return `await call("${this.host}");`
      }
    }
    const custom = new Custom()
    const generators: GeneratorLookup = {
      get: (type) => (type === custom.type ? custom : builtinGenerators.get(type)),
    }
    const ir = graph([node('ask', 'http_request', {})], [])
    expect(generateUniversalWorkflow(ir, { generators })).toContain('call("example.org")')
  })

  it('keeps the value of a parallel’s path when the scan misreads the code before it', () => {
    const code = "let row: { a: string }\n/`/.test('x') && row\nconst total = 5"
    const last = node('total', 'step', { inline: true, code })
    const ir = graph(
      [node('both', 'parallel', {}), last, inline('say')],
      [
        ['both', 'total'],
        ['both', 'say'],
      ],
    )
    expect(generateUniversalWorkflow(ir)).toContain('return total;')
  })
})
