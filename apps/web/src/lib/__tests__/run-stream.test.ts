import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followRunStream, MIN_REOPEN_MS, STEPS_POLL_MS, stepsPollInterval } from '../run-stream'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Lets the gaps between opens pass until `following` is over. */
async function throughGaps(following: Promise<void>): Promise<void> {
  let over = false
  const settled = following.finally(() => {
    over = true
  })
  while (!over) await vi.advanceTimersByTimeAsync(MIN_REOPEN_MS)
  await settled
}

function responseOf(events: string[], status = 200): Response {
  return new Response(events.map((event) => `event: ${event}\ndata: {}\n\n`).join(''), { status })
}

/** Follows a run whose streams answer with `streams`, one per open. */
function follow(streams: Response[], signal = new AbortController().signal, drive = true) {
  const seen = { opens: 0, changes: 0, waitsForView: 0 }
  const following = followRunStream({
    open: async () => {
      seen.opens++
      return streams.shift() ?? responseOf([], 500)
    },
    onChange: () => {
      seen.changes++
    },
    whenVisible: async () => {
      seen.waitsForView++
    },
    signal,
  })
  return { seen, finished: drive ? throughGaps(following) : following }
}

describe('followRunStream', () => {
  it('counts run, step and done as changes and stops once the stream ends', async () => {
    const { seen, finished } = follow([responseOf(['run', 'step', 'step', 'done'])])
    await finished
    expect(seen).toEqual({ opens: 1, changes: 4, waitsForView: 0 })
  })

  it('opens the stream again after a timeout, once the page is in view', async () => {
    const { seen, finished } = follow([
      responseOf(['run', 'timeout']),
      responseOf(['timeout']),
      responseOf(['run', 'done']),
    ])
    await finished
    expect(seen).toEqual({ opens: 3, changes: 3, waitsForView: 2 })
  })

  it.each([
    ['ends with an error event', responseOf(['run', 'error'])],
    ['is refused', responseOf([], 404)],
  ])('does not open the stream again when it %s', async (_name, response) => {
    const { seen, finished } = follow([response, responseOf(['run'])])
    await finished
    expect(seen.opens).toBe(1)
  })

  it('does not open the stream again after the page has left', async () => {
    const leaving = new AbortController()
    const seen = { opens: 0 }
    await throughGaps(
      followRunStream({
        open: async () => {
          seen.opens++
          return responseOf(['timeout'])
        },
        onChange: () => {},
        whenVisible: async () => leaving.abort(),
        signal: leaving.signal,
      }),
    )
    expect(seen.opens).toBe(1)
  })
})

describe('a stream being live', () => {
  it('is told while each stream is read, and when it ends or fails', async () => {
    const live: boolean[] = []
    await throughGaps(
      followRunStream({
        open: async () =>
          live.length === 0 ? responseOf(['run', 'timeout']) : responseOf([], 500),
        onChange: () => {},
        onLive: (now) => live.push(now),
        whenVisible: async () => {},
        signal: new AbortController().signal,
      }),
    )
    // Open, closed at the timeout; the reopen was refused, so it never went live again.
    expect(live).toEqual([true, false])
  })

  it.each([
    [true, false, STEPS_POLL_MS],
    [true, true, false],
    [false, false, false],
    [false, true, false],
  ] as const)('steps poll (active %s, streaming %s) → %s', (active, streaming, interval) => {
    expect(stepsPollInterval(active, streaming)).toBe(interval)
  })
})

describe('opening a stream again', () => {
  it('waits out a gap since the last open, however fast the server says timeout', async () => {
    const { seen, finished } = follow(
      [responseOf(['timeout']), responseOf(['timeout']), responseOf(['done'])],
      undefined,
      false,
    )
    await vi.advanceTimersByTimeAsync(MIN_REOPEN_MS - 1)
    expect(seen.opens).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(seen.opens).toBe(2)
    await vi.advanceTimersByTimeAsync(MIN_REOPEN_MS)
    await finished
    expect(seen.opens).toBe(3)
  })

  it('stops waiting when the page is left', async () => {
    const leaving = new AbortController()
    const { seen, finished } = follow([responseOf(['timeout'])], leaving.signal, false)
    await vi.advanceTimersByTimeAsync(10)
    leaving.abort()
    await finished
    expect(seen.opens).toBe(1)
  })
})
