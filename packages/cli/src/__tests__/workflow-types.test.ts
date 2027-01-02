import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { bundledNodeDefinitions, type NodeDefinition } from '@awaitstep/ir'
import { workflowModuleTypes } from '../workflow-types.js'

const slack = {
  id: 'slack',
  name: 'Slack',
  version: '1.1.0',
  description: 'Send a message',
  category: 'Messaging',
  author: 'x',
  license: 'MIT',
  configSchema: {
    action: {
      type: 'select',
      label: 'Action',
      required: true,
      options: ['Send Message', 'Upload'],
    },
    channel: { type: 'string', label: 'Channel', required: true },
    token: { type: 'secret', label: 'Token', required: true },
  },
  outputSchema: {},
  providers: ['cloudflare'],
} as unknown as NodeDefinition

const TYPES = workflowModuleTypes([...bundledNodeDefinitions, slack])

/** The compiler's complaints about a workflow file, each as "line: message". */
function complaints(source: string): string[] {
  const files: Record<string, string> = { '/w/workflow.ts': source, '/types/workflow.d.ts': TYPES }
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: false,
    noEmit: true,
    types: [],
    paths: { '@awaitstep/cli': ['/types/workflow.d.ts'] },
  }
  const host = ts.createCompilerHost(options)
  const read = host.readFile.bind(host)
  const exists = host.fileExists.bind(host)
  host.readFile = (name) => files[name] ?? read(name)
  host.fileExists = (name) => Object.hasOwn(files, name) || exists(name)
  const program = ts.createProgram(Object.keys(files), options, host)
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const line =
      diagnostic.file && diagnostic.start !== undefined
        ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1
        : 0
    return `${diagnostic.file?.fileName ?? ''}:${line}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`
  })
}

const FILE = `import { defineWorkflow, branch, loop, node, sleep, step, end } from '@awaitstep/cli'
export default defineWorkflow({
  name: 'Order follow-up',
  runtime: { provider: 'cloudflare', env: [{ name: 'TOKEN', secret: true }] },
  flow: [
    step('fetch_order', { name: 'Fetch order', code: './steps/fetch-order.ts' }),
    branch('paid', { name: 'Paid?', branches: [{ label: 'yes', condition: 'fetch_order.paid' }, { label: 'no', condition: '' }] }, {
      yes: [node('slack', 'tell', { name: 'Tell', version: '1.1.0', action: 'Send Message', channel: '#orders' })],
      no: [sleep('nap', { name: 'Wait', duration: '1 day' }), end()],
    }),
    loop('each', { name: 'Each', loopType: 'forEach', collection: '{{fetch_order.items}}', itemVar: 'item' }, { body: [] }),
  ],
})
`

// Each test runs the TypeScript compiler over the generated types: slow on a busy machine.
describe('the types of a workflow file', { timeout: 60_000 }, () => {
  it('are valid declarations, and take a well written file without a complaint', () => {
    expect(complaints(FILE)).toEqual([])
  })

  it.each([
    ['an input the node doesn’t have', FILE.replace("duration: '1 day'", "duraton: '1 day'"), 9],
    ['a value outside a node’s options', FILE.replace("'Send Message'", "'Send'"), 8],
    ['a required input left out', FILE.replace(", channel: '#orders'", ''), 8],
    ['a path the branch’s conditions don’t name', FILE.replace('no: [sleep', 'maybe: [sleep'), 9],
    ['a path a loop doesn’t have', FILE.replace('{ body: [] }', '{ each: [] }'), 11],
    ['a node with no name', FILE.replace("name: 'Fetch order', ", ''), 6],
    ['a workflow with no name', FILE.replace("  name: 'Order follow-up',\n", ''), 2],
  ])('flag %s where it is written', (_name, source, line) => {
    const found = complaints(source)
    expect(found.length).toBeGreaterThan(0)
    expect(found[0]).toContain(`/w/workflow.ts:${line}:`)
  })

  it('take a step’s code as the function its file exports, or as the file’s path, and nothing else', () => {
    const imported = FILE.replace(
      'export default',
      'declare const fetchOrder: (given: { env: unknown }) => Promise<{ paid: boolean }>\nexport default',
    )
    expect(
      complaints(imported.replace("code: './steps/fetch-order.ts'", 'code: fetchOrder')),
    ).toEqual([])
    const wrong = complaints(FILE.replace("code: './steps/fetch-order.ts'", 'code: 5'))
    expect(wrong[0]).toContain('/w/workflow.ts:6:')
  })

  it('take what says how a node runs and whether a function returns it', () => {
    const file = FILE.replace(
      "code: './steps/fetch-order.ts'",
      "code: inline(async () => ({ paid: true })), inline: true, export: true, exportAs: 'order'",
    )
      .replace("action: 'Send Message'", "action: 'Send Message', inline: true, export: false")
      .replace('step, end }', 'step, end, inline }')
    expect(complaints(file)).toEqual([])
    const wrong = complaints(file.replace('export: true', "export: 'yes'"))
    expect(wrong[0]).toContain('/w/workflow.ts:6:')
  })

  it('leaves a node that isn’t installed here unchecked, and says nothing of it', () => {
    expect(
      complaints(
        FILE.replace("node('slack', 'tell'", "node('discord', 'tell'").replace(
          "action: 'Send Message'",
          'anything: 1',
        ),
      ),
    ).toEqual([])
  })
})
