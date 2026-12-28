import { describe, expect, it } from 'vitest'
import type { ConfigSchema, WorkflowNode } from '@awaitstep/ir'
import { createGenerationContext } from '../context.js'
import { resolveNodeExpressions } from '../graph/generate-helpers.js'
import { generateCustomNodeModule, generateCustomNodeParts } from '../graph/generators/custom.js'
import { transpileToJS } from '../transpile.js'

const configSchema: ConfigSchema = {
  settings: {
    label: 'Settings',
    fields: {
      filter: { type: 'json', label: 'Filter' },
      note: { type: 'string', label: 'Note' },
    },
  },
}

const TEMPLATE = 'export default async function (ctx) {\n  return ctx.config\n}'

function resolved(data: Record<string, unknown>, schema?: ConfigSchema): WorkflowNode {
  const node: WorkflowNode = {
    id: 'send',
    type: 'custom:send',
    name: 'Send',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }
  return resolveNodeExpressions(node, (id) => id, {}, schema)
}

/** What the template receives when the run's payload is `{ x }`. */
async function received(
  data: Record<string, unknown>,
  x?: unknown,
  schema: ConfigSchema | undefined = configSchema,
): Promise<Record<string, unknown>> {
  const node = resolved(data, schema)
  const ctx = createGenerationContext([node])
  generateCustomNodeModule(node, TEMPLATE, ctx, 'workflow', { configSchema })
  const js = await transpileToJS(ctx.files[0]!.source)
  const url = `data:text/javascript,${encodeURIComponent(js)}`
  const module = (await import(/* @vite-ignore */ url)) as {
    default: (args: object) => Promise<Record<string, unknown>>
  }
  return module.default({ env: { KEY: 'secret' }, inputs: { event: { payload: { x } } } })
}

const X = '{{event.payload.x}}'
const HOSTILE = 'a", "op": "neq", "b": "\\ \n\u2028'

describe('a JSON field saved as text', () => {
  it.each([
    ['a value in quotes stays one string', `{"v": "${X}"}`, HOSTILE, { v: HOSTILE }],
    ['a value inside a longer string', `["Hi ${X}!"]`, HOSTILE, [`Hi ${HOSTILE}!`]],
    ['a number in quotes is text', `{"v": "${X}"}`, 5, { v: '5' }],
    ['a number without quotes is a number', `{"v": ${X}}`, 5, { v: 5 }],
    ['number text without quotes is a number', `{"v": ${X}}`, '10', { v: 10 }],
    ['other text without quotes is text', `{"v": ${X}}`, '1, "w": 2', { v: '1, "w": 2' }],
    ['JSON text without quotes is text', `{"v": ${X}}`, '{"$ne":1}', { v: '{"$ne":1}' }],
    ['an object without quotes is itself', `{"v": ${X}}`, { a: [1] }, { v: { a: [1] } }],
    ['a missing value without quotes is null', `{"v": ${X}, "w": 1}`, undefined, { v: null, w: 1 }],
    ['a fallback, its quotes escaped', '{"v": "{{event.payload.x ?? \\"none\\"}}"}', undefined, { v: 'none' }], // prettier-ignore
    ['a fallback, its quotes as typed', '{"v": "{{event.payload.x ?? "none"}}"}', undefined, { v: 'none' }], // prettier-ignore
    ['a carriage return beside it', `{"v": "a\\r\\nb ${X}"}`, 'x', { v: 'a\r\nb x' }],
    ['escapes and nesting around it', `{"a\\"b": [[{"v": "\\\\${X}"}]]}`, 'x', { 'a"b': [[{ v: '\\x' }]] }], // prettier-ignore
  ])('%s', async (_name, filter, x, expected) => {
    const { filter: text } = await received({ filter }, x)
    expect(typeof text).toBe('string')
    expect(JSON.parse(text as string)).toEqual(expected)
  })

  it('writes the text around an expression as it is typed', async () => {
    const filter = `{"a": "$\{env.KEY}", "b": "env.KEY", "__proto__": 1, "v": "${X}"}`
    const { filter: text } = await received({ filter }, 'x')
    expect(text).toBe('{"a":"${env.KEY}","b":"env.KEY","__proto__":1,"v":"x"}')
  })

  it.each([
    ['one expression is its value', X, { a: 1 }, { a: 1 }],
    ['one plain entry', `doc-${X}`, 'a"b', 'doc-a"b'],
    ['no expression', '{"a": 1}', undefined, '{"a": 1}'],
  ])('keeps %s', async (_name, filter, x, expected) => {
    expect((await received({ filter }, x)).filter).toEqual(expected)
  })

  it('leaves a text field that looks like JSON as text', async () => {
    expect((await received({ note: `{"v": "${X}"}` }, 'a"b')).note).toBe('{"v": "a"b"}')
  })

  it('reads JSON text safely when no settings say which fields are JSON', async () => {
    const node = resolved({ filter: `{"v": "${X}"}`, note: `{ ${X} }` })
    expect(JSON.stringify(node.data)).toContain('$jsonText(')
    expect(String(JSON.parse(JSON.stringify(node.data)).note)).toBe('`{ ${event.payload.x} }`')
  })

  it.each([
    ['an expression in a key', `{"${X}": 1}`, 'is in a key'],
    ['JSON it can’t read', `{"v": ${X}${X}}`, 'isn’t valid JSON'],
    ['an expression that would add a key', `{"v": 1, ${X}}`, 'isn’t valid JSON'],
  ])('refuses %s', (_name, filter, message) => {
    expect(() => resolved({ filter }, configSchema)).toThrow(message)
  })
})

describe('a JSON field saved as a list or an object', () => {
  it.each([
    ['text stays one string', { v: X }, HOSTILE, { v: HOSTILE }],
    ['a number stays a number', { v: X }, 5, { v: 5 }],
    ['true/false stays itself', { v: X }, false, { v: false }],
    ['an object goes in as text', { v: X }, { $ne: 'x' }, { v: '{"$ne":"x"}' }],
    ['a missing value is null, its key kept', { v: X }, undefined, { v: null }],
    ['a date is its text', { v: X }, new Date(0), { v: '1970-01-01T00:00:00.000Z' }],
    ['any depth is filled in', { a: [{ b: [X, `n ${X}`] }] }, 1, { a: [{ b: [1, 'n 1'] }] }],
    ['a list in a list stays a list', [['h'], [X]], 2, [['h'], [2]]],
    ['a missing entry of a list is null', [X], undefined, [null]],
    ['an entry of a list is its value', [X], { a: 1 }, [{ a: 1 }]],
    ['a value in an object in a list is its value', [{ v: X }], { a: 1 }, [{ v: { a: 1 } }]],
    ['a missing one there is null, its key kept', [{ v: X }], undefined, [{ v: null }]],
  ])('%s', async (_name, filter, x, expected) => {
    expect((await received({ filter }, x)).filter).toEqual(expected)
  })

  it('adds no second fallback to an expression that has one', () => {
    const node = resolved({ filter: [{ v: '{{event.payload.x ?? "none"}}' }] }, configSchema)
    expect(JSON.stringify(node.data)).not.toContain('?? null')
  })

  it('works in a node written into its entry file too', async () => {
    const node = resolved({ filter: { v: X } }, configSchema)
    const ctx = createGenerationContext([node])
    const { classDefinition, stepCode } = generateCustomNodeParts(node, TEMPLATE, ctx, 'script')
    const js = await transpileToJS(
      `${classDefinition}\nexport default async (env: any, event: any) => {\n${stepCode}\nreturn ${ctx.varName('send')}\n}`,
    )
    const module = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(js)}`)
    expect(await module.default({}, { payload: { x: 5 } })).toEqual({ filter: { v: 5 } })
  })
})
