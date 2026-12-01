/** Data is sent only on a check this recent. */
export const ACCESS_FRESH_MS = 15_000
/** With nothing to send, access is still checked this often. */
export const ACCESS_CHECK_MS = 25_000
/** A check that takes longer has failed. */
export const ACCESS_TIMEOUT_MS = 5_000

class CheckTooSlow extends Error {
  override name = 'CheckTooSlow'
}

export interface StreamGuard {
  /** Whether the viewer may be sent data now: checked again unless the last check is recent. */
  allow(): Promise<boolean>
  /** Aborts when the viewer has lost access, or whether they have can't be told. */
  readonly lost: AbortSignal
  /** A check said no, rather than failing to answer. */
  readonly refused: boolean
  stop(): void
}

/**
 * Keeps a long stream to what its viewer may still read. A request is
 * authorised once, when it opens; a stream outlives that. The check has a
 * clock of its own, so neither a busy run nor a read that never answers holds
 * it up, and one that throws or hangs ends the stream like a refusal.
 */
export function streamGuard(
  mayRead: () => Promise<boolean>,
  /** Told of a check that failed, for the log. */
  onError?: (error: unknown) => void,
): StreamGuard {
  const lost = new AbortController()
  let passedAt = Date.now()
  let refused = false
  let checking: Promise<boolean> | null = null

  const check = (): Promise<boolean> => {
    checking ??= (async () => {
      // From when it was asked: the answer is no newer than that.
      const askedAt = Date.now()
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), ACCESS_TIMEOUT_MS)
      })
      try {
        const passed = await Promise.race([mayRead(), late])
        if (passed === true) passedAt = askedAt
        else {
          refused = passed === false
          if (passed === 'late') onError?.(new CheckTooSlow())
          lost.abort()
        }
      } catch (error) {
        onError?.(error)
        lost.abort()
      } finally {
        clearTimeout(timer)
        checking = null
      }
      return !lost.signal.aborted
    })()
    return checking
  }
  const clock = setInterval(() => {
    if (!lost.signal.aborted) void check()
  }, ACCESS_CHECK_MS)

  return {
    lost: lost.signal,
    get refused() {
      return refused
    },
    async allow() {
      if (lost.signal.aborted) return false
      return Date.now() - passedAt < ACCESS_FRESH_MS ? true : check()
    },
    stop: () => clearInterval(clock),
  }
}
