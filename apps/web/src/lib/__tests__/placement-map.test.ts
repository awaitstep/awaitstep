import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { mapRails, placeLabel, placementMap } from '../ide/placement-map'
import { choiceKey, flowChoices } from '../ide/step-flow-choices'
import { orderSteps, type OrderEdge } from '../ide/step-order'

function draw(nodes: [id: string, type?: string][], links: OrderEdge[]) {
  const list = nodes.map(([id, type = 'step']): WorkflowNode => ({
    id,
    type,
    name: id,
    version: '1.0.0',
    provider: 'cloudflare',
    data: {},
  }))
  const edges = links.map((link, i) => ({ id: `e${i}`, ...link }))
  const rows = orderSteps(
    list.map((n, i) => ({ id: n.id, type: n.type, position: { x: 0, y: i * 80 } })),
    edges,
  )
  const byId = new Map(list.map((n) => [n.id, n]))
  const choices = flowChoices(true, rows, byId, edges, nodes[0]![0])
  const lines = placementMap(rows, edges, choices)
  const text = lines.map((line) => {
    const pad = '  '.repeat(line.depth)
    if (line.type === 'step') return `${pad}${line.row.nodeId}`
    if (line.type === 'arm') return `${pad}[${line.label}]`
    if (line.type === 'shared') return `${pad}(${line.nodeId})`
    return `${pad}+ ${line.choice.label}`
  })
  const shown = lines.flatMap((line) => (line.type === 'slot' ? [choiceKey(line.choice)] : []))
  const named = choices.map((choice) => placeLabel(choice, edges, byId))
  return { text, shown, named, rails: mapRails(lines), offered: choices.map(choiceKey) }
}

const link = (source: string, target: string, label?: string): OrderEdge => ({
  source,
  target,
  label,
})

describe('placementMap', () => {
  it('puts each place on the line where the step lands, inside its own branch', () => {
    const { text } = draw(
      [['a'], ['wait', 'wait_for_event'], ['x'], ['shared']],
      [
        link('a', 'wait'),
        link('wait', 'x', 'onEvent'),
        link('wait', 'shared', 'onTimeout'),
        link('x', 'shared'),
      ],
    )
    expect(text).toEqual([
      '+ Before the first step',
      'a',
      '+ After a',
      'wait',
      '  [onEvent]',
      '  + Into onEvent',
      '  x',
      '  + After x',
      '  (shared)',
      '  [onTimeout]',
      '  + Into onTimeout',
      '  shared',
      '  + After shared',
    ])
  })

  it('names a picked place by its branch and the step it goes before', () => {
    const { named } = draw(
      [['t', 'try_catch'], ['x'], ['after']],
      [link('t', 'x', 'try'), link('t', 'after', 'then')],
    )
    expect(named).toEqual(
      expect.arrayContaining(['In try, before x', 'In catch of t', 'After t, before after']),
    )
  })

  it('draws no line to a step nothing leads to', () => {
    const { text, rails } = draw([['a'], ['b'], ['alone']], [link('a', 'b')])
    const at = text.indexOf('alone')
    expect(rails[at]!.above).toBe(false)
    expect(rails[at - 1]!.below).toBe(false)
    expect(rails[text.indexOf('b')]!.above).toBe(true)
  })

  it.each<[string, [string, string?][], OrderEdge[]]>([
    ['a chain', [['a'], ['b']], [link('a', 'b')]],
    [
      'an empty branch of a try/catch, and what follows it',
      [['t', 'try_catch'], ['x'], ['after']],
      [link('t', 'x', 'try'), link('t', 'after', 'then')],
    ],
    [
      'a loop with nothing after it',
      [['l', 'loop'], ['x'], ['y']],
      [link('l', 'x', 'body'), link('x', 'y')],
    ],
    [
      'a plain step with two ways on that meet again',
      [['a'], ['b'], ['c']],
      [link('a', 'b'), link('a', 'c'), link('b', 'c')],
    ],
    [
      'a branch that goes straight to where the others meet',
      [['g', 'branch'], ['x'], ['meet']],
      [link('g', 'x', 'yes'), link('g', 'meet', 'no'), link('x', 'meet')],
    ],
    [
      'parallel arms inside a branch, and a step nothing leads to',
      [['g', 'branch'], ['p', 'parallel'], ['x'], ['y'], ['z'], ['alone']],
      [link('g', 'p', 'yes'), link('p', 'x'), link('p', 'y'), link('p', 'z', 'then')],
    ],
  ])('shows every place exactly once: %s', (_name, nodes, links) => {
    const { shown, offered } = draw(nodes, links)
    expect([...shown].sort()).toEqual([...offered].sort())
  })
})
