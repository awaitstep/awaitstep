import { describe, expect, it } from 'vitest'
import type { ScriptIR, WorkflowNode } from '@awaitstep/ir'
import { createGenerationContext, generateCustomNode } from '@awaitstep/codegen'
import { generateScriptBundle } from '../../codegen/generate.js'
import { handlerModulesFromTriggerCode } from '../../codegen/handler-modules.js'

const TEXT = '`Order shipped\nconst total = 5\n  Tracking: 12`'

const node = (id: string, type: string, data: Record<string, unknown>): WorkflowNode => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data,
})

/** A function that runs `code` inline, then the step it returns; inside a branch when `nested`. */
function functionSource(
  code: string,
  nested = false,
  after?: string,
  totalName = 'EXPORT_total',
): string {
  const total = { ...node('total', 'step', { code: 'return 1' }), name: totalName }
  const branch = node('if', 'branch', { branches: [{ label: 'yes', condition: 'true' }] })
  const ir: ScriptIR = {
    kind: 'script',
    metadata: { name: 'f', version: 1, createdAt: '', updatedAt: '' },
    nodes: [
      node('say', 'step', { inline: true, code }),
      ...(nested ? [branch] : []),
      total,
      ...(after ? [node('mail', 'step', { inline: true, code: after })] : []),
    ],
    edges: [
      ...(nested
        ? [
            { id: 'e1', source: 'say', target: 'if' },
            { id: 'e2', source: 'if', target: 'total', label: 'yes' },
          ]
        : [{ id: 'e1', source: 'say', target: 'total' }]),
      ...(after ? [{ id: 'e3', source: 'total', target: 'mail' }] : []),
    ],
    entryNodeId: 'say',
  }
  const files = generateScriptBundle(ir).files
  return files.find((file) => file.path === 'awaitstep/function.ts')!.source
}

describe('multi-line text in code', () => {
  it('is generated exactly as written in a custom node’s template', () => {
    const template = `export default async function (ctx) {\n  const text = ${TEXT}\n  return { text }\n}`
    const code = generateCustomNode(
      node('say', 'custom_say', {}),
      template,
      createGenerationContext([{ id: 'say', name: 'say' }]),
    )
    expect(code).toContain(TEXT)
  })

  it('stays as written when annotated trigger code becomes handler files', () => {
    const { files } = handlerModulesFromTriggerCode(
      `@fetch function handler(request, env, ctx) {\n  const text = ${TEXT}\n  return new Response(text)\n}\n`,
      'workflow',
    )
    expect(files.find((file) => file.path === 'handlers/fetch.ts')!.source).toContain(TEXT)
  })

  it('keeps a text line that reads like a returned node’s declaration', () => {
    const source = functionSource(`const text = ${TEXT}`, true)
    expect(source).toContain(TEXT)
    expect(source).toMatch(/^ +total = await flow\.step/m)
  })

  it('keeps a value read by a text that also looks like a step’s label', () => {
    const text = '`flow.step("\n${total}\n")`'
    const source = functionSource('const a = 1', false, `const mail = ${text}`, 'total')
    expect(source).toContain(text)
    expect(source).toMatch(/^ +const total = await flow\.step/m)
  })

  it.each([
    ['a division after !', 'const a = 1, b = 2\nconst p = `${a! / b!} (1/2)`'],
    ['a regular expression after a comment', "const p = 'x'.replace(/* ticks */ /`/g, '')"],
    ['a regular expression after a condition', "if (event) /`/.test('y')"],
  ])('still returns a function’s value after %s', (_, code) => {
    expect(functionSource(code)).toMatch(/return \{ ?total/)
  })

  // The second case is one the scan gets wrong: what it does to one step never reaches another.
  it.each([
    ['a letter past ASCII before a division', 'const prixé = 4\nconst p = `${prixé / 2} (1/2)`'],
    ['a regular expression after an object type', "let row: { a: string }\n/`/.test('x') && row"],
  ])('fills a nested returned value after %s, with a later text naming it', (_, code) => {
    const source = functionSource(code, true, `const mail = ${TEXT}`)
    expect(source).toMatch(/^ +total = await flow\.step/m)
    expect(source).toContain(TEXT)
  })
})
