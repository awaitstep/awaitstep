import { expect, it } from 'vitest'
import { isCallRun } from '../run-page.js'

it.each([
  ['call_abc', 'dashboard', true],
  ['call_abc', null, true],
  ['call_abc', 'direct', false],
  ['order-42', 'direct', false],
] as const)('%s, started by %s, is a call: %s', (instanceId, trigger, call) => {
  expect(isCallRun({ instanceId, trigger })).toBe(call)
})
