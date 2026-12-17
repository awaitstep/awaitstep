import { describe, expect, it } from 'vitest'
import { fieldExpressionErrors, scopeForNewNode } from '../expressions/field-errors'

const scope = {
  nodeId: 'me',
  upstream: new Set(['a']),
  allNodeIds: new Set(['a', 'me']),
}

describe('fieldExpressionErrors', () => {
  it('keys each field’s first problem, including fields named like Object’s own', () => {
    const errors = fieldExpressionErrors({ constructor: '{{}}', title: '{{}} {{nope.x}}' }, scope)
    expect(Object.keys(errors)).toEqual(['constructor', 'title'])
    expect(errors.constructor).toMatch(/isn’t a valid expression/)
  })

  it('reads a built-in node’s code fields as code', () => {
    expect(fieldExpressionErrors({ body: 'f({{}})' }, scope, undefined, 'http_request')).toEqual({})
  })
})

describe('scopeForNewNode', () => {
  const step = (
    id: string,
    code = `export default async function ${id}() { return { v: 1 } }`,
  ) => ({
    id,
    type: 'step',
    name: id.toUpperCase(),
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code },
  })
  const nodes = [step('a'), step('b')]
  const edges = [{ id: 'e1', source: 'a', target: 'b' }]
  const custom = (data: Record<string, unknown>) => ({
    id: 'new',
    name: 'New',
    type: 'custom',
    data,
  })

  it('lets a node placed after A read A but not B', () => {
    const placed = scopeForNewNode(
      { nodes, edges, entryNodeId: 'a' },
      { after: 'a', edgeId: 'e1' },
      custom({}),
    )
    expect(placed.upstream.has('a')).toBe(true)
    expect(placed.upstream.has('b')).toBe(false)
  })

  it('refuses what the fields read when only one path to the place runs it', () => {
    // a → branch → b on one arm, c on the other → join; the node goes after the join.
    const branched = [
      step('a'),
      {
        id: 'br',
        type: 'branch',
        name: 'Br',
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          branches: [
            { label: 'yes', condition: 'a.v > 0' },
            { label: 'no', condition: '' },
          ],
        },
      },
      step('b'),
      step('c'),
      step('j'),
    ]
    const joined = [
      { id: 'e1', source: 'a', target: 'br' },
      { id: 'e2', source: 'br', target: 'b', label: 'yes' },
      { id: 'e3', source: 'br', target: 'c', label: 'no' },
      { id: 'e4', source: 'b', target: 'j' },
      { id: 'e5', source: 'c', target: 'j' },
    ]
    const data = { text: '{{b.v}}' }
    const placed = scopeForNewNode(
      { nodes: branched, edges: joined, entryNodeId: 'a' },
      { after: 'j' },
      custom(data),
    )
    expect(fieldExpressionErrors(data, placed)).toEqual({
      text: '“b” doesn’t run on every path to this node: the one from “C” doesn’t. Read it where it runs, or set the value before the paths split.',
    })
  })

  it('judges no refs when the place can’t take the node', () => {
    const nowhere = scopeForNewNode(
      { nodes, edges, entryNodeId: 'a' },
      { after: 'gone' },
      custom({}),
    )
    expect(nowhere.upstream.has('anything')).toBe(true)
  })
})
