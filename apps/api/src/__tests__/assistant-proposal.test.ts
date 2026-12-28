import { describe, expect, it } from 'vitest'
import { graphDelta, nodesOf, NO_DELTA, withDelta, type Doc } from '../assistant/proposal/delta.js'
import { needsOf, pathTaken } from '../assistant/proposal/needs.js'
import { editedSince, partOf, unitsOf } from '../assistant/proposal/units.js'
import { BUILD_IR } from './fixtures/mcp-build-ir.js'

// What Steppy proposes, taken apart into the changes a person keeps or discards.

const step = (id: string, name = id) => ({
  ...BUILD_IR.nodes[1]!,
  id,
  name,
  type: 'http_request',
  data: { method: 'GET', url: 'https://api.example.com' },
})
const branch = (...labels: string[]) => ({
  ...step('b', 'Which one'),
  type: 'branch',
  data: { branches: labels.map((label) => ({ label, condition: 'true' })) },
})
const doc = (nodes: object[], edges: [string, string, string?][], extra: object = {}) =>
  ({
    ...BUILD_IR,
    nodes,
    edges: edges.map(([source, target, label], i) => ({
      id: `e${i}`,
      source,
      target,
      ...(label && { label }),
    })),
    entryNodeId: (nodes[0] as { id: string }).id,
    ...extra,
  }) as unknown as Doc

const between = (saved: Doc, next: Doc) => ({ ...graphDelta(saved, next, NO_DELTA), files: {} })

describe('one change of several', () => {
  it('is not kept without the branch path it hangs on, nor that path taken from under it', () => {
    const saved = doc([branch('low'), step('one')], [['b', 'one', 'low']])
    const next = doc(
      [branch('low', 'high'), step('one'), step('two')],
      [
        ['b', 'one', 'low'],
        ['b', 'two', 'high'],
      ],
    )
    const delta = between(saved, next)
    const pick = (id: string) => unitsOf(delta).filter((unit) => unit.id === id)
    const needs = (id: string, how: 'keep' | 'discard') =>
      needsOf(saved, delta, pick(id), how, new Map()).map((unit) => unit.id)
    expect(needs('node:two', 'keep')).toEqual(['node:b'])
    expect(needs('node:b', 'discard')).toEqual(['node:two'])
    expect(needs('node:b', 'keep')).toEqual([])
  })

  it('leaves a step alone whose id is a word every object has', () => {
    const saved = doc([step('one'), step('constructor')], [['one', 'constructor']])
    const next = doc([step('one', 'Renamed'), step('constructor')], [['one', 'constructor']])
    const delta = between(saved, next)
    const [unit] = unitsOf(delta)
    const kept = withDelta(saved, partOf(delta, [unit!]))
    expect([...nodesOf(kept).keys()]).toEqual(['one', 'constructor'])
  })

  it('takes no path away that by now leads to a step', () => {
    const saved = doc([branch('low', 'high'), step('one')], [['b', 'one', 'low']])
    const next = doc([branch('low'), step('one')], [['b', 'one', 'low']])
    const delta = between(saved, next)
    expect(pathTaken(saved, withDelta(saved, delta))).toBeNull()
    const since = doc(
      [branch('low', 'high'), step('one'), step('theirs', 'Theirs')],
      [
        ['b', 'one', 'low'],
        ['b', 'theirs', 'high'],
      ],
    )
    expect(pathTaken(since, withDelta(since, delta))).toEqual({
      of: 'Which one',
      path: 'high',
      to: 'Theirs',
    })
  })

  it('leaves the settings someone else changed meanwhile as they are', () => {
    const bound = (...of: [string, string][]) =>
      doc([step('one')], [], {
        runtime: { resources: of.map(([name, resourceId]) => ({ name, kind: 'kv', resourceId })) },
      })
    const saved = bound(['DB', 'a'], ['CACHE', 'a'])
    const delta = between(saved, bound(['DB', 'steppys'], ['CACHE', 'a']))
    const [unit] = unitsOf(delta)
    const edited = (now: Doc) => editedSince(unit!, delta, now, new Map())

    const added = bound(['DB', 'a'], ['CACHE', 'theirs'], ['MORE', 'b'])
    expect(edited(added)).toBe(false)
    expect(withDelta(added, delta).runtime).toEqual(
      bound(['DB', 'steppys'], ['CACHE', 'theirs'], ['MORE', 'b']).runtime,
    )
    // Written again over what they did: still only its own change.
    const again = { ...graphDelta(added, withDelta(added, delta), delta), files: {} }
    expect(edited(bound(['DB', 'theirs']))).toBe(true)
    expect(editedSince(unit!, again, bound(['DB', 'theirs']), new Map())).toBe(true)
    expect(editedSince(unit!, again, added, new Map())).toBe(false)

    const twice = bound(['DB', 'a'], ['DB', 'b'])
    const more = between(twice, bound(['DB', 'a'], ['DB', 'b'], ['CACHE', 'a']))
    expect(withDelta(twice, more).runtime).toEqual(
      bound(['DB', 'a'], ['DB', 'b'], ['CACHE', 'a']).runtime,
    )
    expect(unitsOf(between(twice, twice))).toEqual([])

    const reordered = bound(['CACHE', 'a'], ['DB', 'a'])
    expect(unitsOf(between(saved, reordered))).toEqual([])
  })

  it('holds a change of how code writes names', () => {
    const nodes = [step('one')]
    const saved = doc(nodes, [])
    const delta = between(saved, doc(nodes, [], { nameStyle: 'lowercase' }))
    expect(unitsOf(delta).map(({ id }) => id)).toEqual(['settings'])
    expect(withDelta(saved, delta)['nameStyle']).toBe('lowercase')
    const lower = doc(nodes, [], { nameStyle: 'lowercase' })
    expect(withDelta(lower, between(lower, saved))['nameStyle']).toBe('typed')
  })
})
