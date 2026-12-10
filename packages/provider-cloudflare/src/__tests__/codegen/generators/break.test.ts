import { describe, it, expect } from 'vitest'
import { generateBreak } from '@awaitstep/codegen'
import type { WorkflowNode } from '@awaitstep/ir'

const V = '1.0.0'
const P = 'cloudflare'

function exitNode(condition?: string): WorkflowNode {
  return {
    id: 'break-1',
    type: 'break',
    name: 'Exit',
    position: { x: 0, y: 0 },
    version: V,
    provider: P,
    data: condition !== undefined ? { condition } : {},
  }
}

describe('generateBreak', () => {
  describe('outside loop (return)', () => {
    it('generates unconditional return', () => {
      expect(generateBreak(exitNode())).toBe('return;')
    })

    it('generates unconditional return for empty condition', () => {
      expect(generateBreak(exitNode(''))).toBe('return;')
    })

    it('generates conditional return', () => {
      const code = generateBreak(exitNode('result.failed'))
      expect(code).toBe('if (result.failed) return;')
    })
  })

  describe('inside a loop', () => {
    it.each([
      ["in the loop's body", { leave: 'break;', setsFlag: false }, 'if (done) break;', false],
      ["in a parallel's arm", { leave: '{ _loop_exit = true; return; }', setsFlag: true }, 'if (done) { _loop_exit = true; return; }', true], // prettier-ignore
    ])('leaves the loop the way its context says: %s', (_where, exit, expected, marksUse) => {
      const loopExit = { ...exit, flag: '_loop_exit', use: { used: false } }
      expect(generateBreak(exitNode('done'), { loopExit })).toBe(expected)
      // In an arm the Exit marks the flag as used, so the loop declares it.
      expect(loopExit.use.used).toBe(marksUse)
    })
  })
})
