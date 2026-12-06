import { describe, expect, it } from 'vitest'
import { handlerModuleScaffold, triggerFetchScaffold } from '@awaitstep/codegen'
import type { ArtifactIR } from '@awaitstep/ir'
import { triggerEntryWrites } from '../lib/trigger-entry-files.js'

const withTrigger = {
  trigger: { inputs: [], http: { method: 'POST' } },
} as unknown as ArtifactIR

describe('triggerEntryWrites', () => {
  it('swaps a stored stock file only through a guarded swap', () => {
    const source = handlerModuleScaffold({ kind: 'fetch', target: 'workflow' })
    const result = triggerEntryWrites({
      ir: withTrigger,
      hadTrigger: false,
      stored: [{ path: 'handlers/fetch.ts', source, hash: 'h1' }],
      seeds: [],
      legacyTriggerCode: false,
    })
    expect(result).toEqual({
      seeds: [],
      swaps: [{ path: 'handlers/fetch.ts', expectedHash: 'h1', source: triggerFetchScaffold() }],
    })
  })

  it('changes an imported stock file before it is written', () => {
    const source = handlerModuleScaffold({ kind: 'fetch', target: 'workflow' })
    const result = triggerEntryWrites({
      ir: withTrigger,
      hadTrigger: false,
      stored: [],
      seeds: [{ path: 'handlers/fetch.ts', source }],
      legacyTriggerCode: false,
    })
    expect(result.seeds).toEqual([{ path: 'handlers/fetch.ts', source: triggerFetchScaffold() }])
  })

  it.each([
    ['trigger code in use', [], true],
    ['an annotated handlers.ts', [{ path: 'handlers.ts', source: '', hash: 'h' }], false],
  ])('leaves a project on %s alone', (_name, stored, legacyTriggerCode) => {
    expect(
      triggerEntryWrites({
        ir: withTrigger,
        hadTrigger: false,
        stored,
        seeds: [],
        legacyTriggerCode,
      }),
    ).toEqual({ seeds: [], swaps: [] })
  })
})
