import { describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))
// The path the emitted bundle reaches the tracker's rules by.
vi.mock('#awaitstep/run-tracker/index', () => import('@awaitstep/sdk'))

const { trackerSink } = await import('../runtime/tracker/run-tracker-object.js')

const RUN = { workflow: 'w', runId: 'r', createdAt: 1, codeAt: 2 }
const event = { t: 'run-start', at: 1, expectBy: 2 } as const

/** A tracker namespace that counts the stubs it hands out; `fail` makes the next call on a stub throw. */
function namespace() {
  const calls: number[] = []
  const state = { stubs: 0, fail: false }
  const ns = {
    idFromName: (name: string) => name,
    get: () => {
      const stub = ++state.stubs
      return {
        events: async () => {
          if (state.fail) {
            state.fail = false
            throw new Error('broken')
          }
          calls.push(stub)
        },
      }
    },
  }
  return { ns: ns as unknown as DurableObjectNamespace, calls, state }
}

describe('the journal’s sink on Cloudflare', () => {
  // Calls on stubs of their own reached a real account's tracker out of order.
  it('makes every call of a run on one stub, so they land in the order they were made', async () => {
    const { ns, calls, state } = namespace()
    const sink = trackerSink(ns)
    await Promise.all([sink.emit(RUN, [event]), sink.emit(RUN, [event]), sink.emit(RUN, [event])])
    expect(calls).toEqual([1, 1, 1])
    expect(state.stubs).toBe(1)
  })

  it('takes a new stub after one failed, and lets the failure through', async () => {
    const { ns, calls, state } = namespace()
    const sink = trackerSink(ns)
    await sink.emit(RUN, [event])
    state.fail = true
    await expect(sink.emit(RUN, [event])).rejects.toThrow('broken')
    await sink.emit(RUN, [event])
    expect(calls).toEqual([1, 2])
  })

  it('says nothing where the Worker has no tracker', async () => {
    await expect(trackerSink(undefined).emit(RUN, [event])).resolves.toBeUndefined()
  })
})
