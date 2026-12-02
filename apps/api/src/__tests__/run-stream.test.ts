import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_CHECK_MS } from '../lib/stream-guard.js'
import type { RunChange, WorkflowRunDetail } from '@awaitstep/codegen'
import {
  ACCESS_LOST,
  LAST_WORD_MS,
  READ_FAILED,
  NOT_YET,
  STREAM_MAX_MS,
  STREAM_BEAT_MS,
  STREAM_TICK_MS,
  runWatchFor,
  streamRun,
} from '../lib/run-stream.js'
import { WATCH_MIN_GAP_MS, WATCH_SAFETY_MS, type RunWatch } from '../lib/run-watch.js'

function detail(status: string, steps: [name: string, status: string][] = []): WorkflowRunDetail {
  return {
    instanceId: 'inst-1',
    status,
    steps: steps.map(([name, stepStatus], i) => ({
      name,
      kind: 'do',
      index: i + 1,
      status: stepStatus,
      attemptCount: 1,
    })),
  } as WorkflowRunDetail
}

/** A watcher a test pushes changes into, closes, or breaks. */
function fakeWatch() {
  const queue: (RunChange | 'close' | Error)[] = []
  let wake: (() => void) | null = null
  const state = { opened: 0, aborted: false }
  let next = 1
  const push = (item: RunChange | 'close' | Error) => {
    queue.push(item)
    wake?.()
    wake = null
  }
  const watch: RunWatch = async function* (signal) {
    state.opened++
    signal.addEventListener('abort', () => {
      state.aborted = true
      wake?.()
    })
    for (;;) {
      const item = queue.shift()
      if (signal.aborted || item === 'close') return
      if (item instanceof Error) throw item
      if (item) {
        yield item
        continue
      }
      await new Promise<void>((resolve) => {
        wake = resolve
      })
    }
  }
  return {
    watch,
    state,
    change: () => push({ eventId: next++, ended: false }),
    end: () => push({ eventId: next++, ended: true }),
    close: () => push('close'),
    fail: (message: string) => push(new Error(message)),
  }
}

/** A stream over a scripted run: `current` is what the next read returns. */
function harness(
  options: {
    watch?: RunWatch | null
    first?: WorkflowRunDetail | typeof NOT_YET | null
    mayRead?: () => Promise<boolean>
    /** Waited on as each event is sent: a viewer who is slow to take it. */
    taken?: (event: string) => Promise<void> | undefined
  } = {},
) {
  const sent: [string, unknown][] = []
  const viewer = new AbortController()
  const fallbacks: string[] = []
  const run = {
    current: (options.first === undefined ? detail('running') : options.first) as
      WorkflowRunDetail | typeof NOT_YET | null | Error,
    reads: 0,
    readAt: [] as number[],
  }
  const started = Date.now()
  const finished = streamRun({
    read: async () => {
      run.reads++
      run.readAt.push(Date.now() - started)
      if (run.current instanceof Error) throw run.current
      return run.current
    },
    watch: () => options.watch ?? null,
    mayRead: options.mayRead ?? (async () => true),
    send: async (event, data) => {
      sent.push([event, data])
      await options.taken?.(event)
    },
    signal: viewer.signal,
    onFallback: (reason) => fallbacks.push(reason),
  })
  return { sent, viewer, fallbacks, run, finished, events: () => sent.map(([event]) => event) }
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('streamRun without a watcher', () => {
  it('reads every tick, sends only what moved, and closes with done once terminal', async () => {
    const s = harness()
    await advance(0)
    expect(s.sent).toEqual([['run', { status: 'running' }]])

    s.run.current = detail('running', [['a', 'running']])
    await advance(STREAM_TICK_MS)
    await advance(STREAM_TICK_MS)
    expect(s.run.reads).toBe(3)
    expect(s.events()).toEqual(['run', 'step'])

    s.run.current = detail('complete', [['a', 'complete']])
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'step', 'run', 'step', 'done'])
  })

  it('keeps reading a run its provider doesn’t have yet, and watches it only once it does', async () => {
    const w = fakeWatch()
    const s = harness({ first: NOT_YET, watch: w.watch })
    await advance(2 * STREAM_TICK_MS)
    expect(s.events()).toEqual([])
    expect([s.run.reads, w.state.opened]).toEqual([3, 0])
    s.run.current = detail('running')
    await advance(STREAM_TICK_MS)
    expect(s.sent).toEqual([['run', { status: 'running' }]])
    expect(w.state.opened).toBe(1)
    s.viewer.abort()
    await s.finished
  })

  it.each([
    ['is never had', null, ['done']],
    ['is found ended', detail('complete'), ['run', 'done']],
  ])('ends when a run that wasn’t there yet %s', async (_what, then, events) => {
    const s = harness({ first: NOT_YET })
    await advance(STREAM_TICK_MS)
    s.run.current = then
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(events)
  })

  it('ends with timeout at the cap, though the run was never there', async () => {
    const s = harness({ first: NOT_YET })
    await advance(STREAM_MAX_MS)
    await s.finished
    expect(s.events()).toEqual(['timeout'])
  })

  it('ends with timeout at the cap', async () => {
    const s = harness()
    await advance(STREAM_MAX_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'timeout'])
  })

  it('ends for a viewer who may no longer read the run', async () => {
    let allowed = true
    const s = harness({ mayRead: async () => allowed })
    await advance(0)
    allowed = false
    await advance(ACCESS_CHECK_MS)
    await s.finished
    expect(s.sent.at(-1)).toEqual(['ended', { message: ACCESS_LOST }])
  })

  it('says nothing of the run after losing access, however many events one read gave', async () => {
    let allowed = true
    let take!: () => void
    const s = harness({
      first: detail('running', [
        ['a', 'running'],
        ['b', 'running'],
      ]),
      mayRead: async () => allowed,
      taken: (event) => (event === 'run' ? new Promise((resolve) => (take = resolve)) : undefined),
    })
    await advance(0)
    allowed = false
    await advance(ACCESS_CHECK_MS)
    take()
    await advance(LAST_WORD_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'ended'])
  })

  it('says one last word, though access is lost while it is taken', async () => {
    let allowed = true
    const s = harness({
      mayRead: async () => allowed,
      taken: (event) => (event === 'error' ? new Promise(() => {}) : undefined),
    })
    await advance(ACCESS_CHECK_MS - STREAM_TICK_MS)
    s.run.current = new Error('down')
    allowed = false
    await advance(STREAM_TICK_MS + LAST_WORD_MS)
    await s.finished
    expect(s.events().slice(1)).toEqual(['error'])
  })

  it('sends a failed read as an error and stops', async () => {
    const s = harness()
    await advance(0)
    s.run.current = new Error('upstream unreachable')
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.sent.at(-1)).toEqual(['error', { message: READ_FAILED }])
  })

  it('says done when there is nothing to read', async () => {
    const s = harness({ first: null })
    await s.finished
    expect(s.events()).toEqual(['done'])
  })

  it('stops reading when the viewer leaves, without a last event', async () => {
    const s = harness()
    await advance(STREAM_TICK_MS)
    s.viewer.abort()
    await s.finished
    const reads = s.run.reads
    await advance(STREAM_TICK_MS * 5)
    expect(s.run.reads).toBe(reads)
    expect(s.events()).toEqual(['run'])
  })
})

describe('streamRun with a watcher', () => {
  it('opens no watcher for a run that has already ended', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch, first: detail('complete') })
    await s.finished
    expect(w.state.opened).toBe(0)
    expect(s.events()).toEqual(['run', 'done'])
  })

  it('reads only on the safety interval while nothing arrives', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(60_000)
    // The first read, then one per safety interval: 3 in a minute, where ticks make 30.
    expect(s.run.readAt).toEqual([0, WATCH_SAFETY_MS, 2 * WATCH_SAFETY_MS])
    s.viewer.abort()
    await s.finished
  })

  it('reads when a change arrives, and sends what the read shows', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(5_000)
    expect(s.run.reads).toBe(1)

    s.run.current = detail('running', [['a', 'complete']])
    w.change()
    await advance(0)
    expect(s.run.readAt).toEqual([0, 5_000])
    expect(s.sent.at(-1)).toEqual([
      'step',
      { name: 'a', kind: 'do', index: 1, status: 'complete', attemptCount: 1 },
    ])
    s.viewer.abort()
    await s.finished
  })

  it('makes one read for a burst, and keeps reads a second apart', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(100)
    s.run.current = detail('running', [['a', 'running']])
    for (let i = 0; i < 20; i++) w.change()
    await advance(WATCH_MIN_GAP_MS - 100)
    expect(s.run.readAt).toEqual([0, WATCH_MIN_GAP_MS])

    s.run.current = detail('running', [['a', 'complete']])
    w.change()
    w.change()
    await advance(WATCH_MIN_GAP_MS)
    expect(s.run.readAt).toEqual([0, WATCH_MIN_GAP_MS, 2 * WATCH_MIN_GAP_MS])
    s.viewer.abort()
    await s.finished
  })

  it('makes one read for the history a socket replays when it opens, and owes none', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    // The run's past events, as the socket sends them on opening: nothing the first read lacked.
    for (let i = 0; i < 8; i++) w.change()
    await advance(WATCH_SAFETY_MS - 1)
    expect(s.run.readAt).toEqual([0, WATCH_MIN_GAP_MS])
    s.viewer.abort()
    await s.finished
  })

  it('reads once more when a change arrived but the read showed nothing new', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    w.change()
    await advance(5_000)
    expect(s.run.reads).toBe(2)

    w.change()
    await advance(0)
    // The provider's read side was behind; the step shows on the read that is owed.
    s.run.current = detail('running', [['a', 'complete']])
    await advance(WATCH_MIN_GAP_MS)
    expect(s.run.readAt.slice(2)).toEqual([5_000, 5_000 + WATCH_MIN_GAP_MS])
    expect(s.events()).toEqual(['run', 'step'])
    // Only one is owed: after it, back to the safety interval.
    await advance(WATCH_SAFETY_MS - 1)
    expect(s.run.reads).toBe(4)
    s.viewer.abort()
    await s.finished
  })

  it('reads a last time on the ending event, says done, and stops watching', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(5_000)
    s.run.current = detail('terminated')
    w.end()
    await advance(0)
    await s.finished
    expect(s.events()).toEqual(['run', 'run', 'done'])
    expect(w.state.aborted).toBe(true)
    expect(s.fallbacks).toEqual([])
  })

  it.each([
    [
      'fails',
      (w: ReturnType<typeof fakeWatch>) => w.fail('Unexpected response 403'),
      'the watch failed',
    ],
    ['closes before the run ended', (w: ReturnType<typeof fakeWatch>) => w.close(), 'closed'],
  ])('polls every tick once the watcher %s, with no error event', async (_name, breakIt, why) => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(5_000)
    breakIt(w)
    await advance(0)
    expect(s.fallbacks).toHaveLength(1)
    expect(s.fallbacks[0]).toContain(why)

    const before = s.run.reads
    await advance(STREAM_TICK_MS * 3)
    expect(s.run.reads).toBe(before + 3)
    s.run.current = detail('complete')
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'run', 'done'])
  })

  it('reads once more, without going back to polling, when the run still reads as going right after its ending event', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(5_000)
    w.end()
    await advance(0)
    expect(s.run.reads).toBe(2)
    // The provider's read side catches up within the second.
    s.run.current = detail('complete')
    await advance(WATCH_MIN_GAP_MS)
    await s.finished
    expect(s.run.readAt).toEqual([0, 5_000, 5_000 + WATCH_MIN_GAP_MS])
    expect(s.events()).toEqual(['run', 'run', 'done'])
    expect(s.fallbacks).toEqual([])
  })

  it('polls when the run still reads as going a second after its ending event', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(5_000)
    w.end()
    await advance(WATCH_MIN_GAP_MS)
    expect(s.fallbacks).toEqual(['the run ended but still reads as going'])
    s.run.current = detail('complete')
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'run', 'done'])
  })

  it('stops watching and reading when the viewer leaves', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(5_000)
    s.viewer.abort()
    await s.finished
    expect(w.state.aborted).toBe(true)
    await advance(WATCH_SAFETY_MS * 3)
    expect(s.run.reads).toBe(1)
    expect(s.events()).toEqual(['run'])
  })

  it('ends with timeout at the cap and stops watching', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(STREAM_MAX_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'timeout'])
    expect(w.state.aborted).toBe(true)
    // A read every safety interval, none at the cap itself.
    expect(s.run.reads).toBe(STREAM_MAX_MS / WATCH_SAFETY_MS)
  })

  it('keeps the cap after going back to polling', async () => {
    const w = fakeWatch()
    const s = harness({ watch: w.watch })
    await advance(STREAM_MAX_MS - 10_000)
    w.close()
    await advance(10_000)
    await s.finished
    expect(s.events()).toEqual(['run', 'timeout'])
  })
})

describe('runWatchFor', () => {
  const entry = {
    run: { instanceId: 'inst-1' },
    workflowName: 'My Flow',
    deployedName: null,
  }
  const connection = { provider: 'cloudflare', credentials: '{"accountId":"a","apiToken":"t"}' }
  const target = (over: object = {}) =>
    ({ entry, connection: { ...connection, ...over } }) as unknown as Parameters<
      typeof runWatchFor
    >[0]
  const openSocket = () => Promise.reject(new Error('unused'))

  it('watches a run on a provider that pushes, when this runtime can open a socket', () => {
    expect(runWatchFor(target(), openSocket)).toBeTypeOf('function')
  })

  it.each([
    ['this runtime has no socket opener', target(), undefined],
    ['the provider is not one this instance has', target({ provider: 'nowhere' }), openSocket],
    ['the account’s credentials cannot be read', target({ credentials: 'not json' }), openSocket],
    ['the run has no account', { entry, connection: null } as never, openSocket],
  ])('does not watch, and does not throw, when %s', (_why, runTarget, opener) => {
    expect(runWatchFor(runTarget, opener)).toBeNull()
  })
})

describe('a quiet stream', () => {
  it('is written to every STREAM_BEAT_MS, so a runtime notices the viewer has gone, and not after it ends', async () => {
    vi.useFakeTimers()
    const viewer = new AbortController()
    const beat = vi.fn(async () => {})
    const finished = streamRun({
      mayRead: async () => true,
      read: async () => detail('running'),
      send: async () => {},
      beat,
      signal: viewer.signal,
    })
    await vi.advanceTimersByTimeAsync(STREAM_BEAT_MS * 2)
    expect(beat).toHaveBeenCalledTimes(2)
    viewer.abort()
    await finished
    await vi.advanceTimersByTimeAsync(STREAM_BEAT_MS * 2)
    expect(beat).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('ends when it can no longer be written to', async () => {
    const s = streamRun({
      mayRead: async () => true,
      read: async () => detail('running'),
      send: async () => {},
      beat: () => Promise.reject(new Error('closed')),
      signal: new AbortController().signal,
    })
    await advance(STREAM_BEAT_MS)
    await s
    expect(vi.getTimerCount()).toBe(0)
  })
})
