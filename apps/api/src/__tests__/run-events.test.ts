import { describe, it, expect } from 'vitest'
import { diffRun, type RunSeen } from '../lib/run-events.js'
import { storedStep } from './fixtures/stored-run.js'

const seen = (status: string, steps: RunSeen['steps'] = []): RunSeen => ({ status, steps })

describe('diffRun', () => {
  it('emits the run status and every step on the first read', () => {
    const events = diffRun(null, seen('running', [storedStep('fetch')]))
    expect(events.map((e) => e.event)).toEqual(['run', 'step'])
  })

  it('emits nothing for the same steps list, whatever else was read', () => {
    const steps = [storedStep('fetch', 'complete')]
    expect(diffRun(seen('running', steps), seen('running', steps))).toEqual([])
  })

  it('emits nothing for a new list with nothing moved', () => {
    expect(
      diffRun(
        seen('running', [storedStep('fetch', 'complete')]),
        seen('running', [storedStep('fetch', 'complete')]),
      ),
    ).toEqual([])
  })

  it('does not look at the steps when the list is the one it saw, even if the status moved', () => {
    const steps = [storedStep('fetch', 'running')]
    expect(diffRun(seen('running', steps), seen('paused', steps))).toEqual([
      { event: 'run', data: { status: 'paused' } },
    ])
  })

  it('emits only the steps whose status or attempts moved, plus run status changes', () => {
    const before = seen('running', [
      storedStep('fetch', 'running'),
      storedStep('nap', 'waiting', { kind: 'sleep' }),
    ])
    const after = seen('complete', [
      storedStep('fetch', 'complete', { attemptCount: 2 }),
      storedStep('nap', 'waiting', { kind: 'sleep' }),
      storedStep('work [0]', 'running'),
    ])
    expect(diffRun(before, after)).toEqual([
      { event: 'run', data: { status: 'complete' } },
      {
        event: 'step',
        data: { name: 'fetch', kind: 'do', index: 1, status: 'complete', attemptCount: 2 },
      },
      {
        event: 'step',
        data: { name: 'work [0]', kind: 'do', index: 1, status: 'running', attemptCount: 1 },
      },
    ])
  })

  it('keeps loop iterations distinct by index', () => {
    const before = seen('running', [storedStep('work', 'complete')])
    const after = seen('running', [
      storedStep('work', 'complete'),
      storedStep('work', 'running', { stepIndex: 2 }),
    ])
    expect(diffRun(before, after).map((e) => e.data)).toEqual([
      { name: 'work', kind: 'do', index: 2, status: 'running', attemptCount: 1 },
    ])
  })
})
