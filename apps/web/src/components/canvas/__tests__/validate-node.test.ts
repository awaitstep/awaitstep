import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { validateNode } from '../node-config-panel'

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
