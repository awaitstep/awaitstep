import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { validateNode } from '../../../lib/canvas/node-problems'

function sleepUntil(timestamp: unknown): WorkflowNode {
  return {
    id: 'until',
    type: 'sleep_until',
    name: 'Until',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { timestamp },
  }
}

const RULE = 'Timestamp needs a fixed date and time with a time zone, like 2026-01-01T09:00:00Z'

describe('validateNode for a Sleep Until (the panel’s leave check)', () => {
  it.each([
    ['an expression', '{{trigger.at}}', [RULE]],
    ['loose text Date.parse reads', 'June 1, 2026', [RULE]],
    ['a date with no time zone', '2026-06-01T09:30:00', [RULE]],
    ['nothing', '', ['Timestamp is required']],
    ['what the date picker writes', '2026-06-01T09:30:00.000Z', []],
  ])('%s', (_, timestamp, errors) => {
    expect(validateNode(sleepUntil(timestamp))).toEqual(errors)
  })
})

describe('a number set outside its field’s range', () => {
  it('marks the field, so a loop’s Most iterations of 0 is flagged before a save refuses it', async () => {
    const { rangeProblems } = await import('../../../lib/canvas/node-problems')
    const { bundledNodeDefinitions } = await import('@awaitstep/ir')
    const loop = bundledNodeDefinitions.find((d) => d.id === 'loop')!
    const node: WorkflowNode = {
      id: 'l',
      type: 'loop',
      name: 'Repeat',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { loopType: 'while', condition: 'true', maxIterations: 0 },
    }
    expect(rangeProblems(node, loop.configSchema)).toEqual([
      { field: 'maxIterations', message: 'Most Iterations must be at least 1' },
    ])
    // A hidden field is not judged: Count belongs to "times" loops.
    expect(
      rangeProblems({ ...node, data: { ...node.data, count: 0 } }, loop.configSchema),
    ).toHaveLength(1)
  })

  it('keys a missing name to the header, never to a field a node may call `name`', async () => {
    const { nodeProblems, NAME_PROBLEM } = await import('../../../lib/canvas/node-problems')
    const node = { ...sleepUntil('2026-06-01T09:30:00.000Z'), name: ' ' }
    expect(nodeProblems(node)).toEqual([{ field: NAME_PROBLEM, message: 'Step name is required' }])
    expect(NAME_PROBLEM).not.toMatch(/^[A-Za-z_$][\w$]*$/)
  })
})
