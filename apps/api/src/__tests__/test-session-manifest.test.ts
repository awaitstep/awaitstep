import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import {
  callsNotRunIn,
  readSessionManifest,
  sessionManifest,
} from '../lib/test-session-manifest.js'

describe('a session’s stored manifest', () => {
  it('keeps the graph beside the files and gives both back apart', () => {
    const stored = JSON.stringify(sessionManifest([{ path: 'src/a.ts', hash: 'h1' }], 'g1'))
    expect(readSessionManifest(stored)).toEqual({
      files: { 'src/a.ts': 'h1' },
      graphHash: 'g1',
      callsNotRun: null,
      waitsForEvent: false,
    })
  })

  it('keeps that its graph waits for an event, apart from the files', () => {
    const stored = JSON.stringify(sessionManifest([{ path: 'a.ts', hash: 'h' }], 'g1', null, true))
    expect(readSessionManifest(stored)).toMatchObject({
      files: { 'a.ts': 'h' },
      waitsForEvent: true,
    })
  })

  it.each([
    [
      'nothing stored',
      null,
      { files: null, graphHash: null, callsNotRun: null, waitsForEvent: false },
    ],
    ['bad JSON', '{', { files: null, graphHash: null, callsNotRun: null, waitsForEvent: false }],
    [
      'not an object',
      '[1]',
      { files: null, graphHash: null, callsNotRun: null, waitsForEvent: false },
    ],
    [
      'stored before the graph was kept',
      '{"src/a.ts":"h1"}',
      { files: { 'src/a.ts': 'h1' }, graphHash: null, callsNotRun: null, waitsForEvent: false },
    ],
  ])('reads %s', (_name, stored, expected) => {
    expect(readSessionManifest(stored)).toEqual(expected)
  })

  it.each([
    ["await flow.startWorkflow('bill', env.BILLING, {})", 1],
    ["await flow.awaitWorkflow('bill', id, {})", 1],
    ["await flow.callScript({ script: 'score' })", 1],
    ["await flow.sendEvent('bill', id, {})", 0],
    ["// flow.startWorkflow('bill')\nreturn 1", 0],
  ])('counts a step by the calls in its own code: %s', (code, count) => {
    const nodes = [
      { id: 'a', type: 'step', name: 'Bill', data: { code } },
    ] as unknown as WorkflowNode[]
    expect(callsNotRunIn({ nodes })?.count ?? 0).toBe(count)
  })

  it('names the first steps whose calls a session leaves out, and counts them all', () => {
    const nodes = ['sub_workflow', 'step', 'sub_script', 'sub_workflow', 'sub_workflow'].map(
      (type, i) => ({ id: `n${i}`, type, name: `Step ${i}`, data: {} }),
    ) as unknown as WorkflowNode[]
    const calls = callsNotRunIn({ nodes })
    expect(calls).toEqual({ steps: ['Step 0', 'Step 2', 'Step 3'], count: 4 })
    const read = readSessionManifest(JSON.stringify(sessionManifest([], 'g1', calls)))
    expect(read).toEqual({ files: {}, graphHash: 'g1', callsNotRun: calls, waitsForEvent: false })
    expect(callsNotRunIn({ nodes: nodes.slice(1, 2) })).toBeNull()
  })
})
