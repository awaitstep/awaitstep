import { describe, expect, it } from 'vitest'
import { migrateArtifact } from '../migrate.js'
import { nodeExpressionProblems, typedDollarNotice } from '../expressions.js'
import { runNamesOf } from '../run-names.js'

const node = (id: string, type: string, data: Record<string, unknown> = {}, name = id) => ({
  id,
  type,
  name,
  data,
})
const edge = (source: string, target: string, label?: string) => ({ source, target, label })

/** A saved document's node `send`, after the migration. */
function migrated(
  type: string,
  data: Record<string, unknown>,
  { version = 3, nodes = [] as unknown[], edges = [] as unknown[] } = {},
): Record<string, unknown> {
  const doc = {
    irVersion: version,
    nodes: [node('load', 'step', {}, 'Load user'), ...nodes, node('send', type, data)],
    edges,
  }
  const after = migrateArtifact(doc) as { nodes: ReturnType<typeof node>[] }
  return after.nodes.find(({ id }) => id === 'send')!.data
}

const url = (text: string, options?: Parameters<typeof migrated>[2]) =>
  migrated('http_request', { url: text }, options).url

describe('a ${…} saved while it ran as code', () => {
  it.each([
    ['a secret', 'Bearer ${env.KEY}', 'Bearer {{env.KEY}}'],
    ['the event', '${event.payload.id}/${ event.payload.b }', '{{event.payload.id}}/{{event.payload.b}}'], // prettier-ignore
    ['a step', '${Load_user.items[0].id}', '{{Load_user.items[0].id}}'],
    ['a fallback', '${event.payload.x ?? "none"}', '{{event.payload.x ?? "none"}}'],
    ['a dollar sign before it', '$${env.PRICE}', '${{env.PRICE}}'],
    ['one beside an expression', '${env.HOST}/{{load.id}}', '{{env.HOST}}/{{load.id}}'],
    ['a name nothing has', 'Price is ${price.now}', 'Price is ${price.now}'],
    ['a string that failed as a whole', '${price} ${env.KEY}', '${price} ${env.KEY}'],
    ['a shell default', '${HOME:-/root}', '${HOME:-/root}'],
    ['one never closed', '${env.KEY} ${', '${env.KEY} ${'],
    ['a placeholder named like a global', 'curl ${URL}', 'curl ${URL}'],
    ['a call on a value', 'Basic ${btoa(env.KEY + ":")}', 'Basic {{${btoa(env.KEY + ":")}}}'],
    ['a call that reads no value', '${crypto.randomUUID()}', '{{${crypto.randomUUID()}}}'],
    ['code the grammar reads as a path', '${process.env.KEY}', '{{${process.env.KEY}}}'],
    ['code that starts with an operator', '${!event.payload.x}', '{{${!event.payload.x}}}'],
    ['braces in code', '${f({ a: { b: env.KEY } })}', '{{${f({ a: { b: env.KEY } })}}}'],
    ['a global read with no call', '${+new Date}', '{{${+new Date}}}'],
    ['a value beside code', '?k=${env.KEY}&t=${+new Date}', '?k={{env.KEY}}&t={{${+new Date}}}'],
    ['a value beside a placeholder that ran', '${env.KEY}/${1}/${URL}', '{{env.KEY}}/${1}/${URL}'],
    [
      'a line break beside an expression',
      '${env\n.KEY} {{load.id}}',
      '{{${env\n.KEY}}} {{load.id}}',
    ],
    ['a backslash, which was kept', '${env.X ?? "\\u20ac"}', '{{${env.X ?? "\\u20ac"}}}'],
    ['the generated code’s own names', '${flow.event.payload.n}', '{{${flow.event.payload.n}}}'],
    ['a quote in a regex', '${event.s.replace(/"/g, "")} a', '{{${event.s.replace(/"/g, "")}}} a'],
    ['a quote in a comment', "${env.KEY /* it's */}", "{{${env.KEY /* it's */}}}"],
    [
      'code with names of its own',
      '${[1].map(n => n)}/${env.KEY}',
      '{{${[1].map(n => n)}}}/{{env.KEY}}',
    ],
    ['a global nobody listed', '${env.KEY}${foo()}', '{{env.KEY}}{{${foo()}}}'],
    ['a fallback the braces would end', "${env.X ?? '{}}'}", "{{${env.X ?? '{}}'}}}"],
    ['a cast', '${env.KEY as string}/${env.B}', '{{${env.KEY as string}}}/{{env.B}}'],
    ['a cast on a bare name', '${env.B} ${token as string}', '{{env.B}} {{${token as string}}}'],
    ['words', '${your name} ${env.KEY}', '${your name} ${env.KEY}'],
    ['a shell list', '${items[@]} ${#items}', '${items[@]} ${#items}'],
    ['inputs, which an HTTP node never had', '${inputs.Load_user.id}', '${inputs.Load_user.id}'],
  ])('rewrites %s', (_name, before, after) => {
    expect(url(before)).toBe(after)
  })

  it('reaches header and query values, and a registry node’s settings at any depth', () => {
    const headers = { Authorization: 'Bearer ${env.KEY}', Accept: 'text/plain' }
    const http = migrated('http_request', { headers, queryParams: { q: '${env.Q}' }, body: '`${a}`' }) // prettier-ignore
    expect(http).toEqual({
      headers: { Authorization: 'Bearer {{env.KEY}}', Accept: 'text/plain' },
      queryParams: { q: '{{env.Q}}' },
      body: '`${a}`',
    })
    expect(migrated('openai', { prompt: '${env.A}', list: [{ v: ['${env.B}'] }] })).toEqual({
      prompt: '{{env.A}}',
      list: [{ v: ['{{env.B}}'] }],
    })
  })

  it.each([
    ['${inputs.Load_user.id}', '{{Load_user.id}}'],
    ['${inputs["Load_user"].id ?? "x"}', '{{Load_user.id ?? "x"}}'],
    ['${inputs.event.payload.n}', '{{event.payload.n}}'],
    ['${inputs.nothing.id}', '${inputs.nothing.id}'],
    ['${inputs?.Load_user?.id}', '{{${inputs?.Load_user?.id}}}'],
    ['${inputs.Load_user.name.trim()}', '{{${inputs.Load_user.name.trim()}}}'],
  ])('reads a registry node’s inputs: %s', (before, after) => {
    expect(migrated('openai', { prompt: before })).toEqual({ prompt: after })
  })

  it('keeps a value an earlier inline step declares, and refuses a later one’s', () => {
    const code = 'const token = await sign()\nlet { a: count } = x'
    const nodes = [node('sign', 'step', { inline: true, code })]
    const text = 'Bearer ${token} ${count.n}'
    expect(url(text, { nodes, edges: [edge('sign', 'load'), edge('load', 'send')] })).toBe(
      'Bearer {{inputs.token}} {{inputs.count.n}}',
    )
    expect(url(text, { nodes, edges: [edge('send', 'sign')] })).toBe(
      'Bearer {{${token}}} {{${count.n}}}',
    )
  })

  it('refuses what an HTTP node reads of an inline step that no {{…}} can, and leaves a registry node’s', () => {
    const code = 'import { API } from "#app/config"\nconst a = 1,\n  late = 2 // price'
    const nodes = [node('prep', 'step', { inline: true, code })]
    expect(url('${API}/${env.KEY}', { nodes })).toBe('{{${API}}}/{{env.KEY}}')
    expect(url('${late}', { nodes })).toBe('{{${late}}}')
    expect(url('${config}/${price}', { nodes })).toBe('${config}/${price}')
    expect(migrated('openai', { prompt: '${API}' }, { nodes })).toEqual({ prompt: '${API}' })
  })

  it('never reads a loop’s counter or a caught error for a step or an item of that name', () => {
    const each = (itemVar: string) => node('each', 'loop', { loopType: 'forEach', itemVar })
    const edges = [edge('index', 'each'), edge('each', 'send', 'body')]
    const step = { nodes: [node('index', 'step'), each('row')], edges }
    expect(url('${index.id}/${_loop_i}', step)).toBe('{{index.id}}/{{inputs.index}}')
    expect(migrated('openai', { p: '${index}' }, step)).toEqual({ p: '{{inputs.index}}' })
    const item = { nodes: [each('index')], edges: [edge('each', 'send', 'body')] }
    expect(url('${index.id}', item)).toBe('{{${index.id}}}')
    const caught = {
      nodes: [each('error'), node('try', 'try_catch')],
      edges: [edge('each', 'try', 'body'), edge('try', 'send', 'catch')],
    }
    expect(url('${error.id}/${err.message}', caught)).toBe(
      '{{${error.id}}}/{{inputs.error.message}}',
    )
  })

  it.each(['http_request', 'openai'])('never hands a %s node every secret for ${env}', (type) => {
    const after = migrated(type, { url: '${env}', headers: { a: '${env ?? 1}' } })
    expect(after).toEqual({ url: '{{${env}}}', headers: { a: '{{${env ?? 1}}}' } })
  })

  it('takes many nodes after a step that declares many names', () => {
    const code = `const ${Array.from({ length: 30_000 }, (_, n) => `n${n}`).join(' = 1, ')} = 1`
    const http = Array.from({ length: 290 }, (_, n) =>
      node(`h${n}`, 'http_request', { url: '${z}' }),
    )
    const ids = ['big', ...http.map(({ id }) => id), 'send']
    const edges = ids.slice(1).map((id, n) => edge(ids[n]!, id))
    const started = performance.now()
    url('${n7}', { nodes: [node('big', 'step', { inline: true, code }), ...http], edges })
    expect(performance.now() - started).toBeLessThan(1500)
  })

  it.each(['${', "${'\\'}", '${{', '${x'])('takes a large value full of %s', (part) => {
    const started = performance.now()
    migrated('openai', { prompt: part.repeat(200_000) })
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('takes a loop whose item name is no name, for the check to refuse', () => {
    const nodes = [
      node('each', 'loop', { loopType: 'forEach', itemVar: { toString: 1, valueOf: 1 } }),
      node('odd', 'step', { inline: true, code: { toString: 1 } }),
    ]
    const edges = [edge('odd', 'each'), edge('each', 'send', 'body')]
    expect(url('${x.y}', { nodes, edges })).toBe('${x.y}')
  })

  it('leaves what was text already: beside a {{…}} in a registry node, and code fields', () => {
    const prompt = '${env.A} {{load.id}}'
    expect(migrated('openai', { prompt })).toEqual({ prompt })
    expect(migrated('step', { code: 'return `${env.A}`' })).toEqual({ code: 'return `${env.A}`' })
  })

  it('reads a loop’s names and a catch path’s error where they are bound', () => {
    const loop = {
      nodes: [node('each', 'loop', { loopType: 'forEach', itemVar: 'row' }), node('join', 'step')],
      edges: [
        edge('each', 'load', 'body'),
        edge('each', 'join', 'body'),
        edge('load', 'send'),
        edge('join', 'send'),
      ],
    }
    expect(url('${row.id}/${_loop_i}', loop)).toBe('{{inputs.row.id}}/{{inputs.index}}')
    const after = { ...loop, edges: [edge('each', 'load', 'body'), edge('each', 'send', 'then')] }
    expect(url('${row.id}', after)).toBe('${row.id}')
    const caught = {
      nodes: [node('try', 'try_catch')],
      edges: [edge('try', 'load', 'try'), edge('try', 'send', 'catch')],
    }
    expect(url('${err.message}', caught)).toBe('{{inputs.error.message}}')
  })

  it('reads a step’s variable where another node’s id is the step’s name', () => {
    const nodes = [node('a', 'step', {}, 'b'), node('b', 'step', {}, 'c')]
    expect(url('${b.id}/${c.id}', { nodes })).toBe('{{inputs.b.id}}/{{c.id}}')
  })

  it('happens once: a current document’s ${…} is text', () => {
    expect(url('${env.KEY}', { version: 4 })).toBe('${env.KEY}')
    expect(url('${env.KEY}', { version: undefined })).toBe('{{env.KEY}}')
  })
})

describe('code between {{ and }} in a text field', () => {
  const scope = {
    nodeId: 'send',
    upstream: new Set(['load']),
    allNodeIds: new Set(['load', 'send']),
  }
  const problems = (type: string, data: Record<string, unknown>) =>
    nodeExpressionProblems(data, scope, new Set(['headers', 'filter']), type).map(
      ({ message }) => message,
    )

  it.each([
    ['http_request', { headers: { Authorization: 'Basic {{${btoa(env.KEY)}}}' } }],
    ['http_request', { url: 'https://x/{{${process.env.KEY}}}' }],
    ['openai', { filter: [{ v: '{{${load.name.trim()}}}' }] }],
    ['http_request', { headers: { x: `{{\${"${'a'.repeat(5000)}" + env.KEY}}}` } }],
  ])('is refused, so nothing is sent with it as text', (type, data) => {
    expect(problems(type, data)).toEqual([expect.stringContaining('is code')])
  })

  const tags = [
    '{{#if event.x}}',
    '{{upper event.name}}',
    '{{event.name | upper}}',
    '{{ f(env.x) }}',
    '{{f(x)}}',
    '{{event-date}}',
    '{{load-name}}',
    '{{Date.now()}}',
    '{{Math.round(event.price)}}',
    '{{(Date.now())}}',
  ]
  it.each(tags)('leaves another template language’s tag alone: %s', (html) => {
    expect(problems('postmark', { model: { html } })).toEqual([])
  })
})

describe('the notice for a typed ${…}', () => {
  it('names the field and the expression that reads the value there, once a node', () => {
    const nodes = [node('each', 'loop', { loopType: 'forEach' }), node('send', 'http_request')]
    const { expressionFor } = runNamesOf(nodes, [edge('each', 'send', 'body')])('send', true)
    const notice = (data: Record<string, unknown>) =>
      typedDollarNotice('http_request', data, expressionFor)
    expect(notice({ url: '${item.id}', headers: { a: '${b}', c: '${d}' } })).toBe(
      '“${item.id}” in “url” is sent as typed. To insert a value, write {{inputs.item.id}}. 1 more setting has one too.',
    )
    expect(notice({ url: '${price}' })).toBe(
      '“${price}” in “url” is sent as typed. To insert a value, write {{…}}.',
    )
    expect(notice({ url: '{{item.id}}' })).toBeUndefined()
  })
})
