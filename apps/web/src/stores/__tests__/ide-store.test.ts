import { beforeEach, describe, expect, it } from 'vitest'
import type { GeneratedFile } from '@awaitstep/codegen'
import { useIdeStore } from '../ide-store'

const baseline = new Map<string, GeneratedFile>([
  ['a.ts', { path: 'a.ts', source: 'base', role: 'module' }],
])

describe('useIdeStore (session)', () => {
  beforeEach(() => {
    useIdeStore.getState().resetSession()
  })

  it('tracks drafts and reconciles them against the baseline', () => {
    const s = useIdeStore.getState()
    s.setDraft('a.ts', 'edited', 'h1')
    s.setDraft('b.ts', 'new', null)
    useIdeStore.getState().reconcileDrafts(baseline)
    expect(useIdeStore.getState().drafts).toEqual({
      'a.ts': { source: 'edited', baseHash: 'h1' },
      'b.ts': { source: 'new', baseHash: null },
    })
    useIdeStore.getState().setDraft('a.ts', 'base', 'h1')
    useIdeStore.getState().reconcileDrafts(baseline)
    expect(useIdeStore.getState().drafts).toEqual({ 'b.ts': { source: 'new', baseHash: null } })
    useIdeStore.getState().clearDraft('b.ts')
    expect(useIdeStore.getState().drafts).toEqual({})
  })

  it('keeps the hash an edit started from across keystrokes until a save rebases it', () => {
    useIdeStore.getState().setDraft('a.ts', 'e', 'h1')
    useIdeStore.getState().setDraft('a.ts', 'ed', 'h2-newer-fetch')
    expect(useIdeStore.getState().drafts['a.ts']).toEqual({ source: 'ed', baseHash: 'h1' })
    useIdeStore.getState().rebaseDraft('a.ts', 'h3')
    expect(useIdeStore.getState().drafts['a.ts']).toEqual({ source: 'ed', baseHash: 'h3' })
    useIdeStore.getState().rebaseDraft('missing.ts', 'h4')
    expect(useIdeStore.getState().drafts['missing.ts']).toBeUndefined()
  })

  it('moves a draft and its tab when a file is renamed', () => {
    const s = useIdeStore.getState()
    s.openFile('a.ts')
    s.openFile('z.ts')
    useIdeStore.getState().setDraft('a.ts', 'edited', 'h1')
    useIdeStore.getState().moveFile('a.ts', 'config/a.ts')
    expect(useIdeStore.getState()).toMatchObject({
      openPaths: ['z.ts', 'config/a.ts'],
      activePath: 'config/a.ts',
      drafts: { 'config/a.ts': { source: 'edited', baseHash: 'h1' } },
    })
  })

  it('resetSession clears tabs, drafts, conflicts and reveal', () => {
    const s = useIdeStore.getState()
    s.openFile('a.ts')
    s.setDraft('a.ts', 'x', null)
    s.setConflict('a.ts', { currentHash: 'h2' })
    useIdeStore.getState().resetSession()
    expect(useIdeStore.getState()).toMatchObject({
      openPaths: [],
      activePath: null,
      reveal: null,
      conflicts: {},
      drafts: {},
    })
  })
})

describe('useIdeStore (draft flags)', () => {
  beforeEach(() => {
    useIdeStore.getState().resetSession()
  })

  it('a refused save and a dismissed banner last only as long as the unsaved copy', () => {
    const s = useIdeStore.getState()
    s.setDraft('a.ts', 'mine', 'h1')
    s.setConflict('a.ts', { currentHash: 'h2' })
    s.dismissOutside('a.ts', 'h2')
    useIdeStore.getState().clearDraft('a.ts')
    expect(useIdeStore.getState().conflicts).toEqual({})
    expect(useIdeStore.getState().dismissedOutside).toEqual({})
  })

  it('a successful save clears the conflict and the dismissal, since the draft now builds on the server copy', () => {
    const s = useIdeStore.getState()
    s.setDraft('a.ts', 'mine', 'h1')
    s.setConflict('a.ts', { currentHash: 'h2' })
    s.dismissOutside('a.ts', 'h2')
    useIdeStore.getState().rebaseDraft('a.ts', 'h3')
    expect(useIdeStore.getState().conflicts).toEqual({})
    expect(useIdeStore.getState().dismissedOutside).toEqual({})
  })

  it('replaceDrafts and reconcileDrafts forget the flags of files that lost their draft', () => {
    const s = useIdeStore.getState()
    s.setDraft('a.ts', 'mine', 'h1')
    s.setDraft('b.ts', 'mine', 'h1')
    s.setConflict('a.ts', { currentHash: 'x' })
    s.setConflict('b.ts', { currentHash: 'y' })
    useIdeStore.getState().replaceDrafts({ 'b.ts': { source: 'mine', baseHash: 'h1' } })
    expect(Object.keys(useIdeStore.getState().conflicts)).toEqual(['b.ts'])
    // b.ts now matches the baseline: its draft, and with it the flag, go.
    useIdeStore
      .getState()
      .reconcileDrafts(new Map([['b.ts', { path: 'b.ts', source: 'mine', role: 'module' }]]))
    expect(useIdeStore.getState().conflicts).toEqual({})
  })
})
